package com.imvj.cardledger.util

import android.content.Context
import android.util.Log
import com.google.firebase.messaging.FirebaseMessaging
import com.imvj.cardledger.BuildConfig

object FcmHelper {
    private const val TAG = "FcmHelper"

    fun initializeFcm(context: Context) {
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (!task.isSuccessful) {
                if (BuildConfig.DEBUG) Log.w(TAG, "Fetching FCM registration token failed", task.exception)
                return@addOnCompleteListener
            }

            val token = task.result
            if (BuildConfig.DEBUG) Log.d(TAG, "FCM token retrieved")
            NotificationHelper.registerFcmToken(context, token)
        }
    }

    fun subscribeToTopic(topic: String) {
        FirebaseMessaging.getInstance().subscribeToTopic(topic)
            .addOnCompleteListener { task ->
                if (BuildConfig.DEBUG) {
                    if (task.isSuccessful) Log.d(TAG, "Subscribed to topic: $topic")
                    else Log.w(TAG, "Failed to subscribe to topic: $topic", task.exception)
                }
            }
    }

    fun unsubscribeFromTopic(topic: String) {
        FirebaseMessaging.getInstance().unsubscribeFromTopic(topic)
            .addOnCompleteListener { task ->
                if (BuildConfig.DEBUG) {
                    if (task.isSuccessful) Log.d(TAG, "Unsubscribed from topic: $topic")
                    else Log.w(TAG, "Failed to unsubscribe from topic: $topic", task.exception)
                }
            }
    }

    fun deleteFcmToken(context: Context) {
        FirebaseMessaging.getInstance().deleteToken().addOnCompleteListener { task ->
            if (task.isSuccessful) {
                if (BuildConfig.DEBUG) Log.d(TAG, "FCM token deleted")
                context.getSharedPreferences("fcm_prefs", Context.MODE_PRIVATE)
                    .edit()
                    .remove("fcm_token")
                    .apply()
            } else {
                if (BuildConfig.DEBUG) Log.w(TAG, "Failed to delete FCM token", task.exception)
            }
        }
    }
}
