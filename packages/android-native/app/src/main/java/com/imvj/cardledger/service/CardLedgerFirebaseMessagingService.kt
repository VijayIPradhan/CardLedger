package com.imvj.cardledger.service

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.imvj.cardledger.BuildConfig
import com.imvj.cardledger.util.NotificationHelper

class CardLedgerFirebaseMessagingService : FirebaseMessagingService() {

    companion object {
        private const val TAG = "FCMService"
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        if (BuildConfig.DEBUG) Log.d(TAG, "FCM token refreshed")
        NotificationHelper.registerFcmToken(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        if (BuildConfig.DEBUG) Log.d(TAG, "Message received from: ${message.from}")

        val notification = message.notification
        if (notification != null) {
            val title = notification.title ?: "CardLedger Reminder"
            val body = notification.body ?: ""
            if (BuildConfig.DEBUG) Log.d(TAG, "Notification payload - Title: $title")
            showNotification(title, body, message.data)
        } else if (message.data.isNotEmpty()) {
            // Only display data payload when there is no notification payload (prevents duplicates)
            if (BuildConfig.DEBUG) Log.d(TAG, "Data payload keys: ${message.data.keys}")
            handleDataPayload(message.data)
        }
    }

    private fun showNotification(title: String, body: String, data: Map<String, String>) {
        val notificationId = data["card_id"]?.hashCode() ?: System.currentTimeMillis().toInt()
        NotificationHelper.showFcmNotification(
            context = applicationContext,
            title = title,
            body = body,
            notificationId = notificationId
        )
    }

    private fun handleDataPayload(data: Map<String, String>) {
        when (data["type"]) {
            "payment_reminder" -> {
                val title = data["title"] ?: "Payment Reminder"
                val body = data["body"] ?: "You have a payment due soon"
                showNotification(title, body, data)
            }
            "statement_reminder" -> {
                val title = data["title"] ?: "Statement Reminder"
                val body = data["body"] ?: "Your statement will be generated soon"
                showNotification(title, body, data)
            }
            "sync_request" -> {
                if (BuildConfig.DEBUG) Log.d(TAG, "Sync request received")
            }
            else -> {
                if (BuildConfig.DEBUG) Log.w(TAG, "Unknown data payload type: ${data["type"]}")
            }
        }
    }

    override fun onDeletedMessages() {
        super.onDeletedMessages()
        if (BuildConfig.DEBUG) Log.w(TAG, "Some messages were deleted on the server")
    }
}
