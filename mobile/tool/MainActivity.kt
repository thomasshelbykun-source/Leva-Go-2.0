package mz.levago.levago

import android.content.Intent
import android.view.MotionEvent
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    private var alerts: MethodChannel? = null

    override fun configureFlutterEngine(engine: FlutterEngine) {
        super.configureFlutterEngine(engine)
        alerts = MethodChannel(engine.dartExecutor.binaryMessenger, OrderAlerts.channel).apply {
            setMethodCallHandler { call, result ->
                when (call.method) {
                    "initial" -> {
                        result.success(OrderAlerts.path(intent.getStringExtra(OrderAlerts.route)))
                        intent.removeExtra(OrderAlerts.route)
                    }
                    "token" -> OrderAlerts.token(applicationContext) { result.success(it) }
                    "configure" -> {
                        OrderAlerts.configure(applicationContext, call.argument<String>("app").orEmpty(),
                            call.argument<String>("key").orEmpty())
                        result.success(null)
                    }
                    "sync" -> {
                        OrderAlerts.sync(applicationContext)
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        OrderAlerts.path(intent.getStringExtra(OrderAlerts.route))?.let { alerts?.invokeMethod("open", it) }
    }

    private var multiTouch = false

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> multiTouch = false
            MotionEvent.ACTION_POINTER_DOWN -> if (!multiTouch) {
                // Termina o toque inicial antes de a WebView receber o segundo dedo.
                multiTouch = true
                val cancel = MotionEvent.obtain(event)
                cancel.action = MotionEvent.ACTION_CANCEL
                try {
                    super.dispatchTouchEvent(cancel)
                } finally {
                    cancel.recycle()
                }
            }
        }
        if (multiTouch) return true
        return super.dispatchTouchEvent(event)
    }
}
