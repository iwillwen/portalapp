-keep class com.sun.jna.** { *; }
-keep interface link.portalapp.share.Portal { *; }
-keep class * implements com.sun.jna.Library { *; }
# JNA desktop-only AWT helpers are unreachable on Android.
-dontwarn java.awt.Component
-dontwarn java.awt.GraphicsEnvironment
-dontwarn java.awt.HeadlessException
-dontwarn java.awt.Window
