import { e2eCredentials, personaTable, type PersonaRecord } from '../../src/test/stack/env';

export interface Persona extends PersonaRecord {
  key: string;
  password: string;
}

/** A fixture persona as `stack-prepare` left it (id, generated email, status, member type) plus the e2e password. */
export function persona(key: string): Persona {
  const record = personaTable()[key];
  if (!record)
    throw new Error(`unknown persona "${key}"; known: ${Object.keys(personaTable()).join(', ')}`);
  return { key, ...record, password: e2eCredentials().password };
}

export function personaKeys(): string[] {
  return Object.keys(personaTable());
}
