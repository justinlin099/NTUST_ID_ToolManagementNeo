import { resolve } from 'node:path';

/** Simulation is explicit, loopback only, and never uses the normal data directory. */
export function simulatorPort(env: NodeJS.ProcessEnv, defaultDataPath: string) {
  const value = env.NEO_READER_SIMULATOR_PORT;
  if (value === undefined) return undefined;
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535)
    throw new Error('NEO_READER_SIMULATOR_PORT 必須是 1–65535');
  if (
    !env.NEO_DATA_DIR ||
    resolve(env.NEO_DATA_DIR).toLowerCase() === resolve(defaultDataPath).toLowerCase()
  )
    throw new Error('模擬讀卡機必須指定獨立的 NEO_DATA_DIR，不能使用正式資料目錄。');
  return Number(value);
}
