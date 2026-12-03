import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge, ScanEvent, ReaderState } from '../shared/types';
const bridge: Bridge = {
  call: async (action, payload) => {
    const result = await ipcRenderer.invoke('neo:call', action, payload);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  },
  onScan: (handler) => {
    const listener = (_event: unknown, data: ScanEvent) => handler(data);
    ipcRenderer.on('neo:scan', listener);
    return () => ipcRenderer.removeListener('neo:scan', listener);
  },
  onReader: (handler) => {
    const listener = (_event: unknown, data: ReaderState) => handler(data);
    ipcRenderer.on('neo:reader', listener);
    return () => ipcRenderer.removeListener('neo:reader', listener);
  },
};
contextBridge.exposeInMainWorld('neo', bridge);
