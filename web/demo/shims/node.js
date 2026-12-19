// Small stand-ins for node:fs, node:path, node:url, node:util and node:http in the browser demo.
export const mkdirSync = () => {};
export const readFile = async () => { throw new Error('No files in the browser demo.'); };
export const join = (...p) => p.join('/');
export const dirname = p => String(p).split('/').slice(0, -1).join('/') || '.';
export const extname = p => (String(p).match(/\.[^./]*$/) || [''])[0];
export const fileURLToPath = u => String(u);
export const promisify = fn => (...a) => new Promise((res, rej) => fn(...a, (e, v) => (e ? rej(e) : res(v))));
// createServer only records the handler; demo/server.js calls it directly.
export let lastHandler = null;
export const createServer = handler => { lastHandler = handler; return { listen() {}, close(cb) { cb?.(); } }; };
