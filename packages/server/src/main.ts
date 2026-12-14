import { resolve } from 'node:path';
import { parseConfig } from '@lab/engine';
import rawConfig from '../../../experiments/cutoff-frequency/config.json';
import { createLabServer } from './http';

const host = process.env['LAB_HOST'] ?? '127.0.0.1';
const port = Number(process.env['LAB_PORT'] ?? '5174');
const data = resolve(process.env['LAB_DATA_DIR'] ?? '.bench-data');
createLabServer(parseConfig(rawConfig), data, resolve('dist/hosted/index.html')).listen(port, host, () => {
  console.log(`Slotted-line bench listening at http://${host}:${port}`);
});
