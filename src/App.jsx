import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createFolder,
  downloadFile,
  exchangeCodeForTokens,
  formatFileSize,
  getStoredSession,
  listFolderContents,
  logoutFromCognito,
  redirectToLogin,
  uploadFile,
} from "./awsService";
import "./App.css";

// Capture OAuth callback parameters once at startup so React StrictMode re-mounts
// still process the single-use authorization code cleanly after URL cleanup.
function captureInitialOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const state = params.get("state");
  const error = params.get("error");
  const errorDescription = params.get("error_description");

  if (code || error) {
    window.history.replaceState({}, document.title, window.location.pathname);
    return { code, state, error, errorDescription };
  }
  return null;
}

let pendingOAuthCallback = captureInitialOAuthCallback();

function formatDate(isoDate) {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function getParentPath(currentPath) {
  if (!currentPath) return "";
  const segments = currentPath.split("/").filter(Boolean);
  segments.pop();
  return segments.length > 0 ? `${segments.join("/")}/` : "";
}

function CloudIcon({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6.5 19h11a4.5 4.5 0 0 0 .9-8.91A6 6 0 0 0 6.66 8.38 4 4 0 0 0 6.5 19Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 6.5A2.5 2.5 0 0 1 5.5 4h3.9a2 2 0 0 1 1.56.75l1.08 1.35A2 2 0 0 0 13.6 6.85h4.9A2.5 2.5 0 0 1 21 9.35v8.15A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-11Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14 3v5h5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 16V4m0 0-4 4m4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 4v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RefreshIcon({ spinning = false }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      className={spinning ? "spin" : ""}
      aria-hidden="true"
    >
      <path
        d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function NewFolderIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 6.5A2.5 2.5 0 0 1 5.5 4h3.9a2 2 0 0 1 1.56.75l1.08 1.35A2 2 0 0 0 13.6 6.85h4.9A2.5 2.5 0 0 1 21 9.35v8.15A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-11Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M12 10.5v5M9.5 13h5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12h14m0 0-5-5m5 5-5 5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function App() {
  const [session, setSession] = useState(() => getStoredSession());
  const [authLoading, setAuthLoading] = useState(() =>
    Boolean(pendingOAuthCallback?.code && !pendingOAuthCallback?.error)
  );
  const [authError, setAuthError] = useState(() => {
    if (pendingOAuthCallback?.error) {
      const detail =
        pendingOAuthCallback.errorDescription || pendingOAuthCallback.error;
      return `ההתחברות בוטלה או נכשלה: ${detail}`;
    }
    return "";
  });

  const [currentPath, setCurrentPath] = useState("");
  const [directoryState, setDirectoryState] = useState({
    userSub: "",
    path: "",
    folders: [],
    files: [],
  });
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState("");

  const [showFolderForm, setShowFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  const [toast, setToast] = useState(null);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((type, message) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    if (type !== "error") {
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
      }, 4500);
    }
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast(null);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Process Cognito OAuth 2.0 PKCE callback if returning from Hosted UI
  useEffect(() => {
    if (!pendingOAuthCallback) return;

    const callback = pendingOAuthCallback;
    if (callback.error || !callback.code) {
      pendingOAuthCallback = null;
      return;
    }

    let active = true;

    exchangeCodeForTokens(callback.code, callback.state)
      .then((newSession) => {
        pendingOAuthCallback = null;
        if (!active) return;
        setSession(newSession);
        setCurrentPath("");
        setAuthError("");
        setAuthLoading(false);
        showToast("success", `ברוך הבא, ${newSession.user.email}`);
      })
      .catch((err) => {
        pendingOAuthCallback = null;
        if (!active) return;
        setAuthLoading(false);
        setAuthError(err.message || "אירעה שגיאה בתהליך ההתחברות.");
      });

    return () => {
      active = false;
    };
  }, [showToast]);

  const userSub = session?.user?.sub || "";

  // Load current directory whenever user logs in or navigates to another folder
  useEffect(() => {
    if (!userSub) return;

    let active = true;

    listFolderContents(userSub, currentPath)
      .then((result) => {
        if (!active) return;
        setDirectoryState({
          userSub,
          path: currentPath,
          folders: result.folders,
          files: result.files,
        });
      })
      .catch((err) => {
        if (!active) return;
        setDirectoryState({
          userSub,
          path: currentPath,
          folders: [],
          files: [],
        });
        showToast("error", err.message || "שגיאה בטעינת תוכן התיקייה.");
      });

    return () => {
      active = false;
    };
  }, [userSub, currentPath, showToast]);

  const isDirectorySynced =
    directoryState.userSub === userSub && directoryState.path === currentPath;
  const folders = isDirectorySynced ? directoryState.folders : [];
  const files = isDirectorySynced ? directoryState.files : [];
  const isLoadingFiles = Boolean(userSub) && (!isDirectorySynced || isRefreshing);

  const loadDirectory = useCallback(
    async (targetPath, { silent = false } = {}) => {
      if (!userSub) return;

      setIsRefreshing(true);
      try {
        const result = await listFolderContents(userSub, targetPath);
        setDirectoryState({
          userSub,
          path: targetPath,
          folders: result.folders,
          files: result.files,
        });
        if (!silent) {
          showToast("info", "תוכן התיקייה רוענן בהצלחה.");
        }
      } catch (err) {
        showToast("error", err.message || "שגיאה בטעינת תוכן התיקייה.");
      } finally {
        setIsRefreshing(false);
      }
    },
    [userSub, showToast]
  );

  // Focus new folder input when opened
  useEffect(() => {
    if (showFolderForm) {
      folderInputRef.current?.focus();
    }
  }, [showFolderForm]);

  const breadcrumbs = useMemo(() => {
    const segments = currentPath.split("/").filter(Boolean);
    const items = [{ label: "Root", path: "", isRoot: true }];

    let accumulated = "";
    for (const segment of segments) {
      accumulated += `${segment}/`;
      items.push({
        label: segment,
        path: accumulated,
        isRoot: false,
      });
    }
    return items;
  }, [currentPath]);

  const handleLoginClick = async () => {
    setAuthError("");
    try {
      await redirectToLogin();
    } catch (err) {
      setAuthError(err.message || "לא ניתן להפנות לדף ההתחברות של Cognito.");
    }
  };

  const handleLogoutClick = () => {
    logoutFromCognito();
  };

  const handleNavigateToFolder = (relativePath) => {
    setShowFolderForm(false);
    setNewFolderName("");
    setCurrentPath(relativePath);
  };

  const handleGoUp = () => {
    if (!currentPath) return;
    handleNavigateToFolder(getParentPath(currentPath));
  };

  const handleUploadFiles = async (fileList) => {
    const selectedFiles = Array.from(fileList || []);
    if (!selectedFiles.length || !userSub) return;

    setIsUploading(true);
    let uploadedCount = 0;
    const failedNames = [];

    try {
      for (const file of selectedFiles) {
        try {
          await uploadFile(userSub, currentPath, file);
          uploadedCount += 1;
        } catch (err) {
          failedNames.push(`${file.name} (${err.message})`);
        }
      }

      if (uploadedCount > 0) {
        await loadDirectory(currentPath, { silent: true });
      }

      if (failedNames.length === 0) {
        const msg =
          uploadedCount === 1
            ? `הקובץ "${selectedFiles[0].name}" הועלה בהצלחה.`
            : `${uploadedCount} קבצים הועלו בהצלחה.`;
        showToast("success", msg);
      } else {
        showToast(
          "error",
          `הועלו ${uploadedCount} קבצים, אך נכשלו: ${failedNames.join(", ")}`
        );
      }
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleFileInputChange = (event) => {
    handleUploadFiles(event.target.files);
  };

  const handleCreateFolderSubmit = async (event) => {
    event.preventDefault();
    if (!userSub) return;

    const trimmed = newFolderName.trim();
    if (!trimmed) {
      showToast("error", "יש להזין שם תיקייה.");
      return;
    }

    setIsCreatingFolder(true);
    try {
      const created = await createFolder(userSub, currentPath, trimmed);
      setNewFolderName("");
      setShowFolderForm(false);
      await loadDirectory(currentPath, { silent: true });
      showToast("success", `התיקייה "${created.name}" נוצרה בהצלחה.`);
    } catch (err) {
      showToast("error", err.message || "שגיאה ביצירת התיקייה.");
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleDownloadClick = async (file) => {
    if (!userSub) return;

    setDownloadingKey(file.key);
    try {
      await downloadFile(userSub, file.key, file.name);
      showToast("success", `הורדת הקובץ "${file.name}" החלה.`);
    } catch (err) {
      showToast("error", err.message || "שגיאה בהורדת הקובץ.");
    } finally {
      setDownloadingKey("");
    }
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (event) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setIsDragging(false);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    if (event.dataTransfer?.files?.length) {
      handleUploadFiles(event.dataTransfer.files);
    }
  };

  // Loading screen while completing Cognito PKCE callback
  if (authLoading) {
    return (
      <div className="landing-page" dir="rtl">
        <div className="landing-card auth-loading-card">
          <div className="spinner large" aria-hidden="true" />
          <h2>משלים התחברות מאובטחת...</h2>
          <p className="muted-text">מאמת נתונים מול Amazon Cognito</p>
        </div>
      </div>
    );
  }

  // Logged-out landing view
  if (!session) {
    return (
      <div className="landing-page" dir="rtl">
        <main className="landing-card">
          <div className="landing-badge">
            <CloudIcon size={22} />
            <span>Amazon S3 + Cognito PKCE</span>
          </div>

          <h1 className="landing-title">S3 Drive</h1>
          <p className="landing-subtitle">
            אחסון ענן אישי, מהיר ומבודד לכל משתמש — ישירות מהדפדפן מול Amazon S3
          </p>

          {authError && (
            <div className="alert alert-error" role="alert">
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary btn-lg login-cta"
            onClick={handleLoginClick}
          >
            התחברות / הרשמה (Login)
          </button>

          <p className="landing-hint">
            הכניסה והרישום מתבצעים באמצעות Amazon Cognito Managed Login עם אימות דוא&quot;ל וסיסמה.
          </p>

          <div className="feature-grid">
            <div className="feature-item">
              <span className="feature-dot" />
              <div>
                <strong>הפרדת משתמשים מלאה</strong>
                <p>לכל משתמש מרחב קבצים ותיקיות מבודד לפי מזהה אישי.</p>
              </div>
            </div>
            <div className="feature-item">
              <span className="feature-dot" />
              <div>
                <strong>העלאה והורדה ישירה</strong>
                <p>גישה ישירה מבוססת REST API מול Amazon S3 ללא שרת ביניים.</p>
              </div>
            </div>
            <div className="feature-item">
              <span className="feature-dot" />
              <div>
                <strong>תיקיות ותתי-תיקיות</strong>
                <p>יצירה, ניווט מלא עם Breadcrumbs וחזרה לתיקיית האב.</p>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const totalItems = folders.length + files.length;

  return (
    <div className="app-shell" dir="rtl">
      <header className="topbar">
        <div className="topbar-inner">
          <button
            type="button"
            className="brand"
            onClick={() => handleNavigateToFolder("")}
            title="חזרה לתיקיית השורש (Root)"
          >
            <span className="brand-icon">
              <CloudIcon size={22} />
            </span>
            <span className="brand-text">
              <strong>S3 Drive</strong>
              <small>אחסון ענן אישי</small>
            </span>
          </button>

          <div className="user-controls">
            <div className="user-pill" title={session.user.email}>
              <span className="user-avatar" aria-hidden="true">
                {session.user.email.slice(0, 1).toUpperCase()}
              </span>
              <span className="user-email" dir="ltr">
                {session.user.email}
              </span>
            </div>

            <button
              type="button"
              className="btn btn-outline btn-logout"
              onClick={handleLogoutClick}
            >
              <LogoutIcon />
              <span>התנתקות (Logout)</span>
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {toast && (
          <div
            className={`alert alert-${toast.type} toast-banner`}
            role={toast.type === "error" ? "alert" : "status"}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              className="toast-close"
              onClick={dismissToast}
              aria-label="סגור הודעה"
            >
              ×
            </button>
          </div>
        )}

        <section
          className={`drive-card ${isDragging ? "is-dragging" : ""}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* Action Toolbar */}
          <div className="toolbar">
            <div className="toolbar-actions">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="sr-only"
                onChange={handleFileInputChange}
                aria-label="בחירת קבצים להעלאה"
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
              >
                <UploadIcon />
                <span>{isUploading ? "מעלה קבצים..." : "העלאת קובץ"}</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowFolderForm((prev) => !prev)}
                disabled={isCreatingFolder}
              >
                <NewFolderIcon />
                <span>תיקייה חדשה</span>
              </button>

              <button
                type="button"
                className="btn btn-outline"
                onClick={() => loadDirectory(currentPath, { silent: false })}
                disabled={isLoadingFiles}
              >
                <RefreshIcon spinning={isLoadingFiles} />
                <span>רענון</span>
              </button>
            </div>

            <div className="toolbar-meta">
              <span className="count-badge">
                {folders.length} תיקיות · {files.length} קבצים
              </span>
            </div>
          </div>

          {/* Inline New Folder Form */}
          {showFolderForm && (
            <form className="new-folder-bar" onSubmit={handleCreateFolderSubmit}>
              <label htmlFor="new-folder-input" className="new-folder-label">
                שם התיקייה החדשה:
              </label>
              <input
                id="new-folder-input"
                ref={folderInputRef}
                type="text"
                className="text-input"
                placeholder="לדוגמה: מסמכים, Projects, 2026..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                disabled={isCreatingFolder}
                maxLength={120}
              />
              <div className="new-folder-buttons">
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={isCreatingFolder || !newFolderName.trim()}
                >
                  {isCreatingFolder ? "יוצר..." : "צור תיקייה"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setShowFolderForm(false);
                    setNewFolderName("");
                  }}
                  disabled={isCreatingFolder}
                >
                  ביטול
                </button>
              </div>
            </form>
          )}

          {/* Path Navigation & Breadcrumbs */}
          <div className="nav-bar">
            <button
              type="button"
              className="btn btn-outline btn-sm back-btn"
              onClick={handleGoUp}
              disabled={!currentPath || isLoadingFiles}
              title="עלייה לתיקיית האב"
            >
              <BackIcon />
              <span>חזרה לתיקיית האב</span>
            </button>

            <nav className="breadcrumbs" aria-label="נתיב נוכחי">
              {breadcrumbs.map((crumb, index) => {
                const isLast = index === breadcrumbs.length - 1;
                return (
                  <span key={crumb.path || "root"} className="breadcrumb-item">
                    {index > 0 && (
                      <span className="breadcrumb-sep" aria-hidden="true">
                        /
                      </span>
                    )}
                    <button
                      type="button"
                      className={`breadcrumb-btn ${isLast ? "is-current" : ""}`}
                      onClick={() => handleNavigateToFolder(crumb.path)}
                      disabled={isLast}
                      dir={crumb.isRoot ? "ltr" : "auto"}
                    >
                      {crumb.label}
                    </button>
                  </span>
                );
              })}
            </nav>
          </div>

          {/* Drag & Drop Overlay */}
          {isDragging && (
            <div className="drop-overlay" aria-hidden="true">
              <UploadIcon />
              <span>שחרר כאן כדי להעלות לתיקייה הנוכחית</span>
            </div>
          )}

          {/* Directory Content Area */}
          <div className="content-area">
            {isLoadingFiles && totalItems === 0 ? (
              <div className="empty-state">
                <div className="spinner" aria-hidden="true" />
                <p>טוען את תוכן התיקייה...</p>
              </div>
            ) : totalItems === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <FolderIcon />
                </div>
                <h3>התיקייה ריקה</h3>
                <p className="muted-text">
                  ניתן להעלות קבצים (או לגרור אותם לכאן) או ליצור תיקיית משנה חדשה.
                </p>
                <div className="empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading}
                  >
                    <UploadIcon />
                    <span>העלאת קובץ</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowFolderForm(true)}
                  >
                    <NewFolderIcon />
                    <span>תיקייה חדשה</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="drive-table">
                  <thead>
                    <tr>
                      <th className="col-name">שם</th>
                      <th className="col-type">סוג</th>
                      <th className="col-size">גודל</th>
                      <th className="col-date">עדכון אחרון</th>
                      <th className="col-actions">פעולות</th>
                    </tr>
                  </thead>
                  <tbody>
                    {folders.map((folder) => (
                      <tr
                        key={folder.key}
                        className="row-folder"
                        onClick={() => handleNavigateToFolder(folder.relativePath)}
                      >
                        <td className="col-name">
                          <button
                            type="button"
                            className="item-name-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNavigateToFolder(folder.relativePath);
                            }}
                          >
                            <span className="icon-box folder-icon">
                              <FolderIcon />
                            </span>
                            <span className="item-name" dir="auto">
                              {folder.name}
                            </span>
                          </button>
                        </td>
                        <td className="col-type">
                          <span className="type-pill type-folder">תיקייה</span>
                        </td>
                        <td className="col-size muted-text">—</td>
                        <td className="col-date muted-text">—</td>
                        <td className="col-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNavigateToFolder(folder.relativePath);
                            }}
                          >
                            פתח
                          </button>
                        </td>
                      </tr>
                    ))}

                    {files.map((file) => {
                      const isThisDownloading = downloadingKey === file.key;
                      return (
                        <tr key={file.key} className="row-file">
                          <td className="col-name">
                            <div className="item-name-static">
                              <span className="icon-box file-icon">
                                <FileIcon />
                              </span>
                              <span className="item-name" dir="auto" title={file.name}>
                                {file.name}
                              </span>
                            </div>
                          </td>
                          <td className="col-type">
                            <span className="type-pill type-file">קובץ</span>
                          </td>
                          <td className="col-size">
                            <span className="size-text" dir="ltr">
                              {formatFileSize(file.size)}
                            </span>
                          </td>
                          <td className="col-date muted-text" dir="ltr">
                            {formatDate(file.lastModified)}
                          </td>
                          <td className="col-actions">
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={() => handleDownloadClick(file)}
                              disabled={isThisDownloading}
                            >
                              <DownloadIcon />
                              <span>{isThisDownloading ? "מוריד..." : "הורדה"}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
