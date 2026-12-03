import { SerialPort } from 'serialport';
// list() loads and exercises the official platform N-API binding, without opening a port.
await SerialPort.list();
console.log('SerialPort N-API binding verified. No serial port was opened.');
