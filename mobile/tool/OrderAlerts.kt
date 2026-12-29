package mz.levago.levago

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.*
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import org.json.JSONArray

// O telemóvel guarda apenas uma chave limitada aos avisos de cada painel.
// A sessão da conta e os códigos de entrega nunca passam pelo Firebase.
object OrderAlerts {
    const val channel = "levago/pedidos"
    const val route = "levago.encomenda"
    private const val recurring = "levago-pedidos"
    private const val immediate = "levago-pedidos-agora"
    private const val notificationChannel = "pedidos"
    private val apps = listOf("cliente", "estafeta", "admin")
    private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    private fun store(ctx: Context) = ctx.getSharedPreferences(recurring, Context.MODE_PRIVATE)

    fun path(value: String?): String? = value?.takeIf {
        Regex("/(cliente/encomendas|admin/encomendas|estafeta/tarefa)/[A-Za-z0-9_-]{1,80}").matches(it)
    }

    fun token(ctx: Context, callback: (String) -> Unit) {
        if (FirebaseApp.getApps(ctx).isEmpty()) return callback("")
        FirebaseMessaging.getInstance().token.addOnCompleteListener {
            callback(if (it.isSuccessful) it.result.orEmpty() else "")
        }
    }

    @Synchronized fun configure(ctx: Context, app: String, key: String) {
        if (app !in apps || (key.isNotEmpty() && !Regex("[a-f0-9-]{36}").matches(key))) return
        val prefs = store(ctx)
        if (prefs.getString(app, "") != key) {
            val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= 23) {
                manager.activeNotifications.filter { it.tag?.startsWith("$app/") == true }
                    .forEach { manager.cancel(it.tag, it.id) }
            }
            prefs.edit().putString(app, key).remove("seen/$app").apply()
        }
        val work = WorkManager.getInstance(ctx)
        if (apps.none { !prefs.getString(it, "").isNullOrEmpty() }) {
            work.cancelUniqueWork(recurring)
            work.cancelUniqueWork(immediate)
        } else {
            work.enqueueUniquePeriodicWork(recurring, ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<AlertWorker>(15, TimeUnit.MINUTES).setConstraints(network).build())
            sync(ctx)
        }
    }

    fun sync(ctx: Context) {
        WorkManager.getInstance(ctx).enqueueUniqueWork(immediate, ExistingWorkPolicy.APPEND_OR_REPLACE,
            OneTimeWorkRequestBuilder<AlertWorker>().apply {
                if (Build.VERSION.SDK_INT >= 31) setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            }
                .setConstraints(network).build())
    }

    // Revalidar depois de uma interrupção de rede, mesmo se o sinal de push já for antigo.
    fun fetch(ctx: Context): Boolean {
        if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) return true
        var ok = true
        for (app in apps) {
            val key = store(ctx).getString(app, "").orEmpty()
            if (key.isEmpty()) continue
            val conn = URL("https://levago.pages.dev/v1/alerts/device").openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 6500
                conn.readTimeout = 8000
                conn.useCaches = false
                conn.setRequestProperty("X-Alert-Key", key)
                val rotated = store(ctx).getString("token", "").orEmpty()
                if (rotated.isNotEmpty()) {
                    conn.requestMethod = "POST"
                    conn.setRequestProperty("X-Alert-Token", rotated)
                }
                when (conn.responseCode) {
                    200 -> display(ctx, app, key, JSONArray(conn.inputStream.bufferedReader().use { it.readText() }))
                    401, 403 -> synchronized(this) {
                        if (store(ctx).getString(app, "") == key) configure(ctx, app, "")
                    }
                    else -> ok = false
                }
            } catch (_: Exception) {
                ok = false
            } finally {
                conn.disconnect()
            }
        }
        return ok
    }

    @Synchronized private fun display(ctx: Context, app: String, key: String, items: JSONArray) {
        val prefs = store(ctx)
        if (prefs.getString(app, "") != key) return
        val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(NotificationChannel(notificationChannel, "Encomendas", NotificationManager.IMPORTANCE_HIGH))
        }
        val seen = prefs.getStringSet("seen/$app", emptySet()).orEmpty()
        val current = mutableSetOf<String>()
        for (n in 0 until items.length()) {
            val item = items.getJSONObject(n)
            val destination = path(item.optString("path")) ?: continue
            if (!destination.startsWith("/$app/")) continue
            val id = item.getString("id")
            current.add(id)
            if (id in seen) continue
            val open = Intent(ctx, MainActivity::class.java)
                .setAction("mz.levago.OPEN.$id").putExtra(route, destination)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val tap = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val notification = NotificationCompat.Builder(ctx, notificationChannel)
                .setSmallIcon(R.drawable.ic_pedido).setContentTitle(item.getString("title"))
                .setContentText(item.getString("body")).setContentIntent(tap)
                .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true)
                .setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build()
            manager.notify("$app/$id", 1, notification)
        }
        if (Build.VERSION.SDK_INT >= 23) {
            manager.activeNotifications.filter { it.tag?.startsWith("$app/") == true &&
                it.tag?.substringAfter("/") !in current }.forEach { manager.cancel(it.tag, it.id) }
        }
        prefs.edit().putStringSet("seen/$app", current).apply()
    }
}

class AlertWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result =
        if (OrderAlerts.fetch(applicationContext) || runAttemptCount >= 3) Result.success() else Result.retry()
}

class AlertMessaging : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        getSharedPreferences("levago-pedidos", Context.MODE_PRIVATE).edit().putString("token", token).apply()
        OrderAlerts.sync(applicationContext)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data["event"] == "orders") OrderAlerts.sync(applicationContext)
    }
}
