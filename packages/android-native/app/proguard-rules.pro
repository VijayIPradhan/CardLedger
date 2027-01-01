# Keep R8 dead-code shrinking and resource shrinking enabled, but do not obfuscate class names.
# CardLedger is open-source, and aggressive symbol renaming on a sideloaded SMS+finance APK
# frequently triggers static ML/heuristic false positives (e.g. McAfee / Samsung App Protection).
-dontobfuscate
-keepattributes SourceFile,LineNumberTable

# Firebase Cloud Messaging
-keepclassmembers class com.imvj.cardledger.service.CardLedgerFirebaseMessagingService {
    *;
}
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**
