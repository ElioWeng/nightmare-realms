package com.elioweng.nightmarerealmslite;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

/**
 * 极简原生 WebView 壳（ALink 虚拟安卓攻坚版）。
 * 不用 Capacitor：无 native bridge、无 localhost scheme，直接加载
 * assets 里的单文件 HTML（file:///android_asset/www/index.html）。
 * 启动先显示深色加载字样，JS 报错直接画在屏幕上，绝不纯白屏无信息。
 */
public class MainActivity extends Activity {
    private WebView webView;
    private TextView status;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#05060a"));

        status = new TextView(this);
        status.setTextColor(Color.parseColor("#9fb4c8"));
        status.setTextSize(15);
        status.setPadding(48, 48, 48, 48);
        status.setText("NightmareRealms 加载中…\n(WebView shell, hw=" + BuildConfig.HW_ACCEL + ")");
        root.addView(status);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#05060a"));
        // 硬件加速开关：hw 版 LAYER_TYPE_HARDWARE，sw 版软件渲染兜底
        webView.setLayerType(
                BuildConfig.HW_ACCEL ? View.LAYER_TYPE_HARDWARE : View.LAYER_TYPE_SOFTWARE,
                null);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // file:// 页面 fetch 同目录音频 / 跨域信令需要这两项（老 WebView 默认关）
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (android.os.Build.VERSION.SDK_INT >= 21) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                status.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, int errorCode,
                                        String description, String failingUrl) {
                status.setVisibility(View.VISIBLE);
                status.setText("加载失败 " + errorCode + "\n" + description + "\n" + failingUrl);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage msg) {
                if (msg.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    status.setVisibility(View.VISIBLE);
                    status.setText("JS 错误：\n" + msg.message()
                            + "\n" + msg.sourceId() + ":" + msg.lineNumber());
                }
                return true;
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
