// Starts the suite's stub model server, at the address the e2e server's OLLAMA_BASE_URL names. The
// Docker image runner has it listen on every address, so its containers reach it.
import { startModelStub } from './model-stub.ts';

await startModelStub(process.env['E2E_MODEL_STUB_HOST'] ?? '127.0.0.1');
