# PAYCOM Android permissions (Capacitor)

When you add the Android platform (`npm run android:add`), ensure `android/app/src/main/AndroidManifest.xml` includes:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />
<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-feature android:name="android.hardware.camera" android:required="false" />
```

- Camera: used for capturing payment slip photos (`<input type="file" accept="image/*" capture="environment">` and `@capacitor/camera`).
- Notifications: Android 13+ requires runtime `POST_NOTIFICATIONS`; `@capacitor/push-notifications` requests it via `PushNotifications.requestPermissions()`.
- The in-app browser/webview must allow `camera`, `microphone` and `clipboard` permissions on the WebView (`WebSettings.setMediaPlaybackRequiresUserGesture(false)`, `WebChromeClient.onPermissionRequest` grant for PAYCOM + exchange origins).
- `server.allowNavigation` in `capacitor.config.ts` permits the exchange sites (Bybit, Bitget, Binance) and the PAYCOM API inside the app.
