function ts() {
  return new Date().toISOString();
}

export const log = {
  info: (msg, meta) => {
    if (meta !== undefined) console.log(`[${ts()}] [INFO] ${msg}`, meta);
    else console.log(`[${ts()}] [INFO] ${msg}`);
  },
  warn: (msg, meta) => {
    if (meta !== undefined) console.warn(`[${ts()}] [WARN] ${msg}`, meta);
    else console.warn(`[${ts()}] [WARN] ${msg}`);
  },
  error: (msg, err) => {
    if (err !== undefined) console.error(`[${ts()}] [ERROR] ${msg}`, err);
    else console.error(`[${ts()}] [ERROR] ${msg}`);
  },
};
