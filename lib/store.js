// Bundle storage in Vercel Blob (public, content-addressed by the memo hash).
// Optional: without BLOB_READ_WRITE_TOKEN, bundles are only downloadable from the UI.
const enabled = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export async function putBundle(bundle) {
  if (!enabled()) return null;
  const { put } = await import('@vercel/blob');
  const res = await put(`memos/${bundle.hash}.json`, JSON.stringify(bundle), {
    access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json',
  });
  return res.url;
}

export async function getBundleUrl(hash, folder = 'memos') {
  if (!enabled() || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const { head } = await import('@vercel/blob');
  try {
    return (await head(`${folder}/${hash}.json`)).url;
  } catch {
    return null;
  }
}

export async function putJson(path, value) {
  if (!enabled()) return null;
  const { put } = await import('@vercel/blob');
  return (await put(path, JSON.stringify(value), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' })).url;
}
