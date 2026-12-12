import { awsConfig, getRedirectUri } from "./config";

const SESSION_STORAGE_KEY = "s3_drive_auth_session";
const PKCE_VERIFIER_KEY = "s3_drive_pkce_verifier";
const OAUTH_STATE_KEY = "s3_drive_oauth_state";

// Deduplicates in-flight token exchanges (protects single-use OAuth codes in React StrictMode)
const inFlightCodeExchanges = new Map();

function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generateRandomBase64Url(byteLength = 48) {
  const randomBytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(randomBytes);
  return base64UrlEncode(randomBytes);
}

async function computeCodeChallenge(verifier) {
  const data = new TextEncoder().encode(verifier);
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(new Uint8Array(digest));
}

function savePkceValues(verifier, state) {
  sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  sessionStorage.setItem(OAUTH_STATE_KEY, state);
  localStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  localStorage.setItem(OAUTH_STATE_KEY, state);
}

function readPkceValues() {
  return {
    verifier:
      sessionStorage.getItem(PKCE_VERIFIER_KEY) ||
      localStorage.getItem(PKCE_VERIFIER_KEY),
    state:
      sessionStorage.getItem(OAUTH_STATE_KEY) ||
      localStorage.getItem(OAUTH_STATE_KEY),
  };
}

function clearPkceValues() {
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);
  sessionStorage.removeItem(OAUTH_STATE_KEY);
  localStorage.removeItem(PKCE_VERIFIER_KEY);
  localStorage.removeItem(OAUTH_STATE_KEY);
}

/**
 * Decodes a JWT payload with full UTF-8 support.
 */
export function parseJwt(token) {
  if (!token || typeof token !== "string") {
    throw new Error("Invalid JWT token.");
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed JWT token.");
  }

  const base64Url = parts[1];
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const jsonText = new TextDecoder().decode(bytes);
  return JSON.parse(jsonText);
}

/**
 * Returns the persisted auth session if present and unexpired, or null.
 */
export function getStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;

    const session = JSON.parse(raw);
    if (!session?.user?.sub || !session?.tokens?.idToken) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }

    const expiresAt = session.tokens.expiresAt;
    if (expiresAt && Date.now() >= expiresAt - 30_000) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }

    return session;
  } catch {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    return null;
  }
}

export function clearStoredSession() {
  localStorage.removeItem(SESSION_STORAGE_KEY);
  clearPkceValues();
}

/**
 * Starts OAuth 2.0 Authorization Code Grant with PKCE against Cognito Hosted UI.
 */
export async function redirectToLogin() {
  const codeVerifier = generateRandomBase64Url(64);
  const codeChallenge = await computeCodeChallenge(codeVerifier);
  const state = generateRandomBase64Url(24);

  savePkceValues(codeVerifier, state);

  const params = new URLSearchParams({
    client_id: awsConfig.cognito.clientId,
    response_type: "code",
    scope: awsConfig.cognito.scopes,
    redirect_uri: getRedirectUri(),
    code_challenge_method: "S256",
    code_challenge: codeChallenge,
    state,
  });

  const loginUrl = `${awsConfig.cognito.domain}/login?${params.toString()}`;
  window.location.assign(loginUrl);
}

/**
 * Exchanges the Cognito authorization code for tokens using PKCE and persists the session.
 */
export function exchangeCodeForTokens(code, returnedState = null) {
  if (!code) {
    return Promise.reject(new Error("Missing authorization code."));
  }

  if (inFlightCodeExchanges.has(code)) {
    return inFlightCodeExchanges.get(code);
  }

  const exchangePromise = (async () => {
    const { verifier, state: storedState } = readPkceValues();

    if (!verifier) {
      throw new Error("פג תוקף תהליך ההתחברות (חסר PKCE verifier). אנא נסה להתחבר שוב.");
    }

    if (storedState && returnedState && storedState !== returnedState) {
      clearPkceValues();
      throw new Error("אימות אבטחה (state) נכשל. אנא נסה להתחבר שוב.");
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: awsConfig.cognito.clientId,
      code,
      redirect_uri: getRedirectUri(),
      code_verifier: verifier,
    });

    const response = await fetch(`${awsConfig.cognito.domain}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data.id_token) {
      clearPkceValues();
      const detail = data.error_description || data.error || `HTTP ${response.status}`;
      throw new Error(`שגיאה בהשלמת ההתחברות מול Cognito: ${detail}`);
    }

    const payload = parseJwt(data.id_token);
    if (!payload?.sub) {
      clearPkceValues();
      throw new Error("לא ניתן לחלץ מזהה משתמש (sub) מתוך הטוקן.");
    }

    const session = {
      user: {
        sub: payload.sub,
        email: payload.email || payload["cognito:username"] || "משתמש מחובר",
      },
      tokens: {
        idToken: data.id_token,
        accessToken: data.access_token || "",
        expiresAt: payload.exp
          ? payload.exp * 1000
          : Date.now() + (data.expires_in || 3600) * 1000,
      },
    };

    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    clearPkceValues();

    return session;
  })();

  inFlightCodeExchanges.set(code, exchangePromise);
  exchangePromise.finally(() => {
    setTimeout(() => inFlightCodeExchanges.delete(code), 10_000);
  });

  return exchangePromise;
}

/**
 * Clears local tokens and redirects to Cognito Hosted UI /logout endpoint.
 */
export function logoutFromCognito() {
  clearStoredSession();

  const params = new URLSearchParams({
    client_id: awsConfig.cognito.clientId,
    logout_uri: getRedirectUri(),
  });

  const logoutUrl = `${awsConfig.cognito.domain}/logout?${params.toString()}`;
  window.location.assign(logoutUrl);
}

/* ============================================================================
 * Amazon S3 Direct REST API Helpers (User-Isolated under users/${userSub}/)
 * ============================================================================ */

function getUserRootPrefix(userSub) {
  if (!userSub || typeof userSub !== "string" || userSub.includes("/") || userSub.includes("..")) {
    throw new Error("מזהה משתמש לא תקין.");
  }
  return `users/${userSub}/`;
}

export function normalizeRelativePath(path = "") {
  const cleaned = String(path)
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/");

  if (!cleaned) return "";

  const segments = cleaned
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");

  return segments.length > 0 ? `${segments.join("/")}/` : "";
}

function encodeS3Key(key) {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function parseS3Error(response, fallbackMessage) {
  try {
    const text = await response.text();
    if (text) {
      const xml = new DOMParser().parseFromString(text, "application/xml");
      const code = xml.querySelector("Error > Code")?.textContent;
      const message = xml.querySelector("Error > Message")?.textContent;
      if (code || message) {
        return `${fallbackMessage} (${[code, message].filter(Boolean).join(": ")})`;
      }
    }
  } catch {
    // Ignore parse error and use status fallback
  }
  return `${fallbackMessage} (HTTP ${response.status})`;
}

/**
 * Lists folders and files in the current directory only (ListObjectsV2 with delimiter=/).
 */
export async function listFolderContents(userSub, currentPath = "") {
  const userRoot = getUserRootPrefix(userSub);
  const relPath = normalizeRelativePath(currentPath);
  const fullPrefix = `${userRoot}${relPath}`;

  const foldersMap = new Map();
  const files = [];
  let continuationToken = null;

  do {
    const params = new URLSearchParams({
      "list-type": "2",
      prefix: fullPrefix,
      delimiter: "/",
    });

    if (continuationToken) {
      params.set("continuation-token", continuationToken);
    }

    const response = await fetch(`${awsConfig.s3BaseUrl}/?${params.toString()}`, {
      method: "GET",
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(await parseS3Error(response, "שגיאה בטעינת תוכן התיקייה מ-S3"));
    }

    const xmlText = await response.text();
    const xmlDoc = new DOMParser().parseFromString(xmlText, "application/xml");

    if (xmlDoc.querySelector("parsererror")) {
      throw new Error("שגיאה בפענוח תשובת ה-XML מ-Amazon S3.");
    }

    const errorNode = xmlDoc.querySelector("Error");
    if (errorNode) {
      const msg = errorNode.querySelector("Message")?.textContent || "S3 Error";
      throw new Error(`שגיאת S3: ${msg}`);
    }

    // Parse subfolders (<CommonPrefixes>)
    const commonPrefixNodes = xmlDoc.getElementsByTagName("CommonPrefixes");
    for (let i = 0; i < commonPrefixNodes.length; i += 1) {
      const prefixValue =
        commonPrefixNodes[i].getElementsByTagName("Prefix")[0]?.textContent || "";

      if (!prefixValue.startsWith(fullPrefix) || prefixValue === fullPrefix) {
        continue;
      }

      const name = prefixValue.slice(fullPrefix.length).replace(/\/$/, "");
      if (!name) continue;

      const relativePath = prefixValue.slice(userRoot.length);
      foldersMap.set(prefixValue, {
        key: prefixValue,
        name,
        relativePath,
      });
    }

    // Parse files (<Contents>)
    const contentNodes = xmlDoc.getElementsByTagName("Contents");
    for (let i = 0; i < contentNodes.length; i += 1) {
      const node = contentNodes[i];
      const key = node.getElementsByTagName("Key")[0]?.textContent || "";
      const sizeText = node.getElementsByTagName("Size")[0]?.textContent || "0";
      const lastModified =
        node.getElementsByTagName("LastModified")[0]?.textContent || "";

      // Skip directory placeholder markers and anything outside current prefix
      if (!key.startsWith(fullPrefix) || key === fullPrefix || key.endsWith("/")) {
        continue;
      }

      const name = key.slice(fullPrefix.length);
      if (!name || name.includes("/")) {
        continue;
      }

      files.push({
        key,
        name,
        size: Number(sizeText) || 0,
        lastModified,
      });
    }

    const isTruncated =
      xmlDoc.getElementsByTagName("IsTruncated")[0]?.textContent === "true";
    continuationToken = isTruncated
      ? xmlDoc.getElementsByTagName("NextContinuationToken")[0]?.textContent || null
      : null;
  } while (continuationToken);

  const sortByName = (a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

  const folders = Array.from(foldersMap.values()).sort(sortByName);
  files.sort(sortByName);

  return {
    folders,
    files,
    currentPath: relPath,
    fullPrefix,
  };
}

/**
 * Creates a new folder (empty object with trailing slash) inside the current folder.
 */
export async function createFolder(userSub, currentPath = "", folderName) {
  const userRoot = getUserRootPrefix(userSub);
  const relPath = normalizeRelativePath(currentPath);

  const cleanName = String(folderName || "").trim();
  if (!cleanName) {
    throw new Error("יש להזין שם תיקייה.");
  }
  if (cleanName.includes("/") || cleanName.includes("\\")) {
    throw new Error("שם תיקייה אינו יכול להכיל את התווים '/' או '\\'.");
  }
  if (cleanName === "." || cleanName === "..") {
    throw new Error("שם תיקייה אינו חוקי.");
  }

  const key = `${userRoot}${relPath}${cleanName}/`;

  const response = await fetch(`${awsConfig.s3BaseUrl}/${encodeS3Key(key)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
    },
    body: "",
  });

  if (!response.ok) {
    throw new Error(await parseS3Error(response, "שגיאה ביצירת התיקייה ב-S3"));
  }

  return {
    key,
    name: cleanName,
    relativePath: `${relPath}${cleanName}/`,
  };
}

/**
 * Uploads a file directly to the current user's active S3 folder via HTTP PUT.
 */
export async function uploadFile(userSub, currentPath = "", file) {
  if (!file || !file.name) {
    throw new Error("לא נבחר קובץ להעלאה.");
  }

  const userRoot = getUserRootPrefix(userSub);
  const relPath = normalizeRelativePath(currentPath);
  const safeFileName = file.name.replace(/[/\\]/g, "_").trim();
  if (!safeFileName) {
    throw new Error("שם הקובץ אינו תקין.");
  }

  const key = `${userRoot}${relPath}${safeFileName}`;

  const response = await fetch(`${awsConfig.s3BaseUrl}/${encodeS3Key(key)}`, {
    method: "PUT",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });

  if (!response.ok) {
    throw new Error(await parseS3Error(response, `שגיאה בהעלאת הקובץ "${safeFileName}"`));
  }

  return {
    key,
    name: safeFileName,
    size: file.size,
  };
}

/**
 * Downloads a file directly from S3 to the user's computer via blob + anchor element.
 */
export async function downloadFile(userSub, key, fileName) {
  const userRoot = getUserRootPrefix(userSub);
  if (!key || !key.startsWith(userRoot)) {
    throw new Error("אין הרשאה להוריד קובץ מחוץ לתיקיית המשתמש.");
  }

  const response = await fetch(`${awsConfig.s3BaseUrl}/${encodeS3Key(key)}`, {
    method: "GET",
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(await parseS3Error(response, `שגיאה בהורדת הקובץ "${fileName}"`));
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName || key.split("/").pop() || "download";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1500);
}

/**
 * Formats byte size into human-readable string (e.g., 1.4 MB).
 */
export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes === 0) return "0 B";

  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  const formatted = exponent === 0 ? String(Math.round(value)) : value.toFixed(value >= 10 ? 1 : 2);

  return `${formatted} ${units[exponent]}`;
}
