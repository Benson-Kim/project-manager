// The calendar sign-in clients of a desktop build, read from the release settings and kept pure
// for the unit test (scripts/desktop/tests/calendar-clients.test.mjs).

const GOOGLE_ID = /^[\w-]+\.apps\.googleusercontent\.com$/;
const MICROSOFT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Messages name the setting, never its value: a secret pasted into the wrong one must not reach a log.
function setting(env, name, pattern, expected) {
  const value = (env[name] || "").trim();
  if (value !== "" && !pattern.test(value)) throw new Error(`${name} must be ${expected}.`);
  return value;
}

/**
 * Each is empty when the release does not offer that calendar.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ googleClientId: string, googleClientSecret: string, microsoftClientId: string }}
 */
function calendarClients(env) {
  const clients = {
    googleClientId: setting(
      env,
      "PM_CALENDAR_GOOGLE_CLIENT_ID",
      GOOGLE_ID,
      "a Google client ID ending in .apps.googleusercontent.com",
    ),
    googleClientSecret: setting(
      env,
      "PM_CALENDAR_GOOGLE_CLIENT_SECRET",
      /^[\w-]+$/,
      "the client secret Google shows for the same client, with no spaces or quotes",
    ),
    microsoftClientId: setting(
      env,
      "PM_CALENDAR_MICROSOFT_CLIENT_ID",
      MICROSOFT_ID,
      "the Application (client) ID of the Microsoft registration, a GUID",
    ),
  };
  if (clients.googleClientSecret && !clients.googleClientId) {
    throw new Error(
      "PM_CALENDAR_GOOGLE_CLIENT_SECRET is set without PM_CALENDAR_GOOGLE_CLIENT_ID.",
    );
  }
  // Only a release is given a version. A local build may try an ID on its own.
  if (env.PM_VERSION && clients.googleClientId && !clients.googleClientSecret) {
    throw new Error(
      "A release with PM_CALENDAR_GOOGLE_CLIENT_ID needs PM_CALENDAR_GOOGLE_CLIENT_SECRET.",
    );
  }
  return clients;
}

module.exports = { calendarClients };
