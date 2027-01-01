# R8 / ProGuard keep rules for DevPro Dialer (com.devpro.dialer)
# Preserves React Native, Hermes, Expo Modules, LiveKit/WebRTC, OkHttp, and
# all native Telecom / InCallService / Accessibility / ForegroundService classes.

-keepattributes Signature,*Annotation*,EnclosingMethod,InnerClasses,Exceptions,LineNumberTable,SourceFile
-keep class kotlin.Metadata { *; }

# App native packages (Telecom InCallService, CallAudioManager, VoIP agent, RN bridge)
-keep class com.devpro.dialer.** { *; }
-keepclassmembers class com.devpro.dialer.** {
    @com.facebook.react.bridge.ReactMethod <methods>;
    public <init>(...);
}

# Android components
-keep public class * extends android.app.Activity
-keep public class * extends android.app.Application
-keep public class * extends android.app.Service
-keep public class * extends android.telecom.InCallService
-keep public class * extends android.accessibilityservice.AccessibilityService
-keep public class * extends android.content.BroadcastReceiver
-keep public class * extends android.content.ContentProvider

# React Native & JNI / Hermes / SoLoader
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }
-keep class com.facebook.soloader.** { *; }
-keep class com.facebook.yoga.** { *; }
-keepclassmembers class * {
    native <methods>;
}
-keep @com.facebook.proguard.annotations.DoNotStrip class * { *; }
-keepclassmembers class * {
    @com.facebook.proguard.annotations.DoNotStrip *;
}
-keep @com.facebook.proguard.annotations.DoNotStripAny class * { *; }
-keepclassmembers class * implements com.facebook.react.bridge.JavaScriptModule { *; }
-keepclassmembers class * implements com.facebook.react.bridge.NativeModule { *; }
-keepclassmembers class * extends com.facebook.react.bridge.ReactContextBaseJavaModule { *; }

# Expo Modules
-keep class expo.modules.** { *; }
-keep class com.swmansion.** { *; }

# LiveKit Android SDK & WebRTC (native JNI callbacks)
-keep class io.livekit.** { *; }
-keep class org.webrtc.** { *; }
-keep class livekit.** { *; }
-keep class com.google.protobuf.** { *; }

# OkHttp / Okio / Coroutines
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn javax.annotation.**
-dontwarn javax.lang.model.**
-dontwarn kotlin.**
-dontwarn kotlinx.coroutines.**
-dontwarn io.livekit.**
-dontwarn org.webrtc.**
-dontwarn com.google.protobuf.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase
-keep class kotlinx.coroutines.android.AndroidDispatcherFactory { *; }
-keep class kotlinx.coroutines.android.AndroidExceptionPreHandler { *; }
