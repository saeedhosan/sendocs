import { env } from '../app/support/env.js'

export default {
  /*
  |--------------------------------------------------------------------------
  | Encryption Key
  |--------------------------------------------------------------------------
  |
  | The key that protects the client text this service stores: 32 random
  | bytes in base64, with or without a "base64:" prefix (for example:
  | openssl rand -base64 32). It belongs to this service only; the API
  | never has it, and it is never stored in the database. Keys for each
  | use are derived from it. Without it, nothing is stored or searched.
  | Changing it makes stored chunks unreadable, so keep it with the
  | database's backups.
  |
  */

  key: env('AI_ENCRYPTION_KEY', ''),
}
