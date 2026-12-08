import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export function putSignedPart(
  signedUrl: string,
  internalEndpoint: string,
  body: Buffer,
): Promise<string> {
  const signed = new URL(signedUrl);
  const internal = new URL(internalEndpoint);
  const request = internal.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    // Reach MinIO on the Compose network while preserving the signed Host header.
    const upload = request(
      internal,
      {
        method: 'PUT',
        path: signed.pathname + signed.search,
        headers: { host: signed.host, 'content-length': body.length },
      },
      (response) => {
        response.resume();
        if (response.statusCode !== 200 || !response.headers.etag) {
          reject(
            new Error(
              `Signed part PUT failed with HTTP ${response.statusCode}`,
            ),
          );
          return;
        }
        resolve(response.headers.etag);
      },
    );
    upload.on('error', reject);
    upload.end(body);
  });
}
