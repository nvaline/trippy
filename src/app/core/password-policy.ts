/**
 * The client's copy of the password minimum.
 *
 * The real rule lives in the Supabase dashboard, which nothing here can read,
 * so this is a mirror that can drift — the same shape as the length
 * constraints `describeWriteError` exists to backstop. Keeping one constant at
 * least stops the three forms and the error message from drifting apart from
 * *each other*, which they already had: the value appeared in four places.
 *
 * If the dashboard value changes, change this, and expect the server to be the
 * one that wins in between.
 */
export const MIN_PASSWORD_LENGTH = 8;
