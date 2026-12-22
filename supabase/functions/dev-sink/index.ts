import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { devSinkHandler } from './handler.ts';

Deno.serve(devSinkHandler(Deno.env.toObject(), () => postgresSink()));
