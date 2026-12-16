const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const port = parseInt(process.env.PORT || '3000', 10);
const uuid = process.env.UUID || process.env.VLESS_UUID || '';
const wsPath = process.env.WS_PATH || '/ws';
if (!uuid) { console.error('UUID environment variable is required'); process.exit(1); }
function extractEntry(zip, wanted) {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) { if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('zip end of central directory not found');
  const count = zip.readUInt16LE(eocd + 10);
  let off = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    const method = zip.readUInt16LE(off + 10);
    const compSize = zip.readUInt32LE(off + 20);
    const nameLen = zip.readUInt16LE(off + 28);
    const extraLen = zip.readUInt16LE(off + 30);
    const commentLen = zip.readUInt16LE(off + 32);
    const localOff = zip.readUInt32LE(off + 42);
    const name = zip.toString('utf8', off + 46, off + 46 + nameLen);
    if (name === wanted) {
      const lNameLen = zip.readUInt16LE(localOff + 26);
      const lExtraLen = zip.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const data = zip.subarray(dataStart, dataStart + compSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error('unsupported zip method ' + method);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(wanted + ' not found in zip');
}
async function main() {
  const asset = process.arch === 'arm64' ? 'Xray-linux-arm64-v8a.zip' : 'Xray-linux-64.zip';
  const url = 'https://github.com/XTLS/Xray-core/releases/latest/download/' + asset;
  console.log('Downloading Xray from ' + url);
  const res = await fetch(url);
  if (!res.ok) throw new Error('download failed: HTTP ' + res.status);
  const zip = Buffer.from(await res.arrayBuffer());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xray-'));
  const bin = path.join(dir, 'xray');
  fs.writeFileSync(bin, extractEntry(zip, 'xray'), { mode: 0o755 });
  const config = { log: { loglevel: 'warning' }, inbounds: [{ listen: '0.0.0.0', port: port, protocol: 'vless', settings: { clients: [{ id: uuid, level: 0 }], decryption: 'none' }, streamSettings: { network: 'ws', security: 'none', wsSettings: { path: wsPath } }, sniffing: { enabled: true, destOverride: ['http', 'tls'] } }], outbounds: [{ protocol: 'freedom', tag: 'direct' }, { protocol: 'blackhole', tag: 'block' }] };
  const cfgPath = path.join(dir, 'config.json');
  fs.writeFileSync(cfgPath, JSON.stringify(config));
  console.log('Starting Xray VLESS WS on port ' + port + ' path ' + wsPath + ' bin ' + bin);
  const child = spawn(bin, ['run', '-c', cfgPath], { stdio: 'inherit' });
  child.on('error', (e) => { console.error('spawn error', e); process.exit(1); });
  child.on('exit', (code, signal) => { console.error('xray exited', code, signal); process.exit(code || 1); });
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  process.on('SIGINT', () => child.kill('SIGINT'));
}
main().catch((e) => { console.error(e); process.exit(1); });
