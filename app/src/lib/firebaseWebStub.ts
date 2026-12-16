/*
 * Stand-in for the Firebase JS SDK (`firebase/messaging`), which the web part
 * of the messaging plugin imports. Notifications only exist in the native apps
 * (useNotifications.ts), which use the native SDKs, so the web build goes
 * without the JS SDK: vite.config.ts points the import here.
 */
const unavailable = (): never => {
  throw new Error('notifications are only available in the apps')
}

export const deleteToken = unavailable
export const getMessaging = unavailable
export const getToken = unavailable
export const isSupported = async () => false
export const onMessage = unavailable
export const onRegistered = unavailable
export const onUnregistered = unavailable
export const register = unavailable
export const unregister = unavailable
