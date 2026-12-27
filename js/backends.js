// Miejsca, do których aplikacja wysyła sumy dnia. Pełny dziennik zostaje w telefonie.
// Nowe miejsce to kolejny obiekt na liście; jego stan wysyłki trafia do state.sync[id].
import { sendWellness } from './api.js';
import { getKey } from './store.js';

/** `send` dostaje listę rekordów z `dayRecord` i rzuca błąd z tekstem dla użytkownika. */
export const BACKENDS = [
  { id: 'intervals', name: 'Intervals.icu', ready: () => !!getKey(), send: (records) => sendWellness(getKey(), records) },
];
