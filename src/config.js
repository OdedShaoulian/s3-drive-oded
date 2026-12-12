export const awsConfig = {
  region: "us-east-1",
  bucketName: "s3-drive-app-2026-oded",
  s3BaseUrl: "https://s3-drive-app-2026-oded.s3.us-east-1.amazonaws.com",
  cognito: {
    userPoolId: "us-east-1_BhwyTEbLN",
    appClientName: "S3DriveOded",
    clientId: "7o2ips42qle64v5jj86njomhru",
    domain: "https://us-east-1bhwytebln.auth.us-east-1.amazoncognito.com",
    scopes: "email openid phone",
  },
};

export function getRedirectUri() {
  return `${window.location.origin}/`;
}
