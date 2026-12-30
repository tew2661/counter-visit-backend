import { createApp } from './bootstrap';
import { settings } from './config';
async function bootstrap() {
  const app = await createApp();
  app.enableShutdownHooks();
  await app.listen(settings().port);
}
void bootstrap();
