// Engine worker: exposes the engine host over Comlink. Engines are loaded lazily, inside the worker.
import { exposeEngineHost } from '@univerter/core/worker-runtime';
import { registry } from '../registry';

exposeEngineHost(registry);
