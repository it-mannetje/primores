import type { Config, Context } from '@netlify/functions';
import { handle } from '../lib/app.ts';

export default (req: Request, context: Context) => handle(req, context);

export const config: Config = { path: '/*', preferStatic: true };
