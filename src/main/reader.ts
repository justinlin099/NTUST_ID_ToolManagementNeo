import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createConnection, type Socket } from 'node:net';
import { SerialPort } from 'serialport';
import { normalizeUid } from './store';
import type { ReaderState } from '../shared/types';

export class Reader extends EventEmitter {
  constructor(private readonly options: { simulatorPort?: number; retryDelayMs?: number } = {}) {
    super();
    this.state.simulated = Boolean(options.simulatorPort);
    if (
      options.simulatorPort !== undefined &&
      (!Number.isInteger(options.simulatorPort) ||
        options.simulatorPort < 1 ||
        options.simulatorPort > 65535)
    )
      throw new Error('模擬讀卡機連接埠不正確');
  }
  state: ReaderState = {
    connected: false,
    ready: false,
    port: '',
    message: '尚未連接讀卡機',
    baudRate: 9600,
  };
  private port: SerialPort | null = null;
  private simulatorSocket: Socket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private stopped = true;
  private buffer = '';
  private lastUid = '';
  private lastAt = 0;
  private neoFirmware = false;
  async ports() {
    return SerialPort.list();
  }
  update(patch: Partial<ReaderState>) {
    this.state = { ...this.state, ...patch };
    this.emit('status', this.state);
  }
  async start(preferred = '', baudRate = 9600) {
    this.stop();
    this.stopped = false;
    const generation = this.generation;
    this.update({ baudRate });
    await this.connect(generation, preferred, baudRate);
  }
  private schedule(generation: number, preferred: string, baudRate: number) {
    if (this.stopped || generation !== this.generation) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(
      () => void this.connect(generation, preferred, baudRate),
      this.options.retryDelayMs ?? 2500,
    );
  }
  private async connect(generation: number, preferred: string, baudRate: number) {
    if (this.stopped || generation !== this.generation) return;
    if (this.options.simulatorPort) {
      this.connectSimulator(generation, preferred, baudRate);
      return;
    }
    try {
      const ports = await this.ports();
      if (this.stopped || generation !== this.generation) return;
      const candidates = ports.filter(
        (p) => p.vendorId?.toLowerCase() === '1a86' && p.productId?.toLowerCase() === '7523',
      );
      const selected = preferred
        ? ports.find((p) => p.path === preferred)
        : candidates.length === 1
          ? candidates[0]
          : null;
      if (!selected) {
        this.update({
          connected: false,
          ready: false,
          port: '',
          message:
            candidates.length > 1 ? '找到多個候選裝置，請在設定選擇讀卡機' : '等待讀卡機連接',
        });
        this.schedule(generation, preferred, baudRate);
        return;
      }
      const port = new SerialPort({ path: selected.path, baudRate, autoOpen: false });
      this.port = port;
      this.buffer = '';
      this.lastUid = '';
      this.lastAt = 0;
      this.neoFirmware = false;
      port.on('data', (data: Buffer) => {
        if (generation === this.generation) this.feed(data.toString('utf8'));
      });
      port.on('error', (error: Error) => {
        if (generation !== this.generation) return;
        this.update({ message: `讀卡機錯誤：${error.message}`, ready: false });
        if (!port.isOpen) this.schedule(generation, preferred, baudRate);
      });
      port.on('close', () => {
        if (generation !== this.generation) return;
        this.port = null;
        this.update({ connected: false, ready: false, message: '讀卡機已拔除，正在重新連接' });
        this.schedule(generation, preferred, baudRate);
      });
      port.open((error) => {
        if (generation !== this.generation) {
          if (port.isOpen) port.close();
          return;
        }
        if (error) {
          this.port = null;
          this.update({
            connected: false,
            ready: false,
            message: '無法開啟序列埠，請確認舊讀卡程式或序列監控已關閉',
          });
          this.schedule(generation, preferred, baudRate);
        } else
          this.update({
            connected: true,
            ready: false,
            port: selected.path,
            message: '已連接，等待裝置就緒或首次刷卡',
          });
      });
    } catch (error) {
      if (this.stopped || generation !== this.generation) return;
      this.update({
        connected: false,
        ready: false,
        message: `連線失敗：${error instanceof Error ? error.message : '未知錯誤'}`,
      });
      this.schedule(generation, preferred, baudRate);
    }
  }
  private connectSimulator(generation: number, preferred: string, baudRate: number) {
    this.buffer = '';
    this.lastUid = '';
    this.lastAt = 0;
    this.neoFirmware = false;
    const socket = createConnection({ host: '127.0.0.1', port: this.options.simulatorPort! });
    this.simulatorSocket = socket;
    socket.on('connect', () => {
      if (generation !== this.generation) {
        socket.destroy();
        return;
      }
      this.update({
        connected: true,
        ready: false,
        port: `模擬：127.0.0.1:${this.options.simulatorPort}`,
        message: '模擬讀卡機已連接，等待就緒',
      });
    });
    socket.on('data', (data) => {
      if (generation === this.generation) this.feed(data.toString('utf8'));
    });
    socket.on('error', () => {
      if (generation === this.generation)
        this.update({ connected: false, ready: false, message: '模擬讀卡機無法連接，正在重試' });
    });
    socket.on('close', () => {
      if (generation !== this.generation) return;
      this.simulatorSocket = null;
      this.update({ connected: false, ready: false, message: '模擬讀卡機已斷線，正在重新連接' });
      this.schedule(generation, preferred, baudRate);
    });
  }
  feed(chunk: string) {
    this.buffer += chunk;
    if (this.buffer.length > 4096) {
      this.buffer = '';
      this.update({ message: '收到過長資料，已略過，請重新刷卡' });
      return;
    }
    let index: number;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      if (line === 'STATUS:Ready') {
        this.update({ ready: true, message: '讀卡機就緒' });
        continue;
      }
      if (line === 'STATUS:Firmware:Neo/1') {
        this.neoFirmware = true;
        continue;
      }
      if (line.startsWith('STATUS:')) continue;
      try {
        const uid = normalizeUid(line);
        const at = Date.now();
        if (uid === this.lastUid && at - this.lastAt < 1500) continue;
        this.lastUid = uid;
        this.lastAt = at;
        this.update({ ready: true, message: '讀卡機就緒' });
        this.emit('scan', { id: randomUUID(), uid, at: new Date(at).toISOString() });
      } catch {
        this.update({ message: '收到無法辨識的讀卡資料，請重新刷卡' });
      }
    }
  }
  feedback(success: boolean) {
    if (this.neoFirmware && this.simulatorSocket?.writable) {
      this.simulatorSocket.write(success ? 'BEEP:OK\n' : 'BEEP:ERROR\n');
      return;
    }
    if (this.neoFirmware && this.port?.isOpen)
      this.port.write(success ? 'BEEP:OK\n' : 'BEEP:ERROR\n', (error) => {
        if (error) this.update({ message: '蜂鳴器回覆失敗，請確認連線' });
      });
  }
  stop() {
    this.stopped = true;
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.simulatorSocket?.destroy();
    this.simulatorSocket = null;
    const port = this.port;
    this.port = null;
    if (port?.isOpen) port.close();
    this.update({ connected: false, ready: false, port: '', message: '讀卡機已停止' });
  }
}
