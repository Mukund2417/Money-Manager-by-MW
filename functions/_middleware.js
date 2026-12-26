import { checkNetwork } from '../rate-limiter/src/client.js';

export async function onRequest({ request, env, next }) {
  const limited = await checkNetwork(request, env);
  return limited || next();
}
