import {authConfiguration} from '../src/auth-service.js';
const config=authConfiguration(process.env);
if(config.error){console.error(config.error);process.exitCode=1;}else console.log('Supabase public configuration is valid. No connection or account request was made.');
