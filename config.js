// Snapdoc cloud settings. Snapdoc shares one Supabase project with other apps of the same owner;
// all of its tables and its storage bucket carry the sd_ prefix.
// A publishable key is designed to be shipped publicly; row level security on the server decides
// what a signed-in user may read or write, and visitors who are not signed in get nothing.
// If the project address changes, also change the connect-src entry of the
// Content-Security-Policy in index.html.
// googleClientId: the OAuth client id of the Google Cloud project for the Google Drive copies
// (a public id by design). Empty: the Drive section stays off.
window.APP_CONFIG = window.APP_CONFIG || {
  supabaseUrl: 'https://nqhzfommnfpxayjafits.supabase.co',
  supabaseKey: 'sb_publishable_0BQhJS28t579EpTUavb43w_hiCWpwrW',
  googleClientId: '873358018805-g1s51crb4r6en0cm1qftt7nua9i8kn52.apps.googleusercontent.com'
};
