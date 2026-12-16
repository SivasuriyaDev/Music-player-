import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const appBuildGradlePath = path.join(androidDir, 'app', 'build.gradle');
const gradlewPath = path.join(androidDir, 'gradlew');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');
const sourceLogoPng = path.join(rootDir, 'public', 'app-icon.png');
const capacitorConfigPath = path.join(rootDir, 'capacitor.config.json');

if (!fs.existsSync(androidDir)) {
  console.error('Android project folder not found. Run "npx cap add android" first.');
  process.exit(1);
}

let appPackage = 'com.isaistream.app';
try {
  if (fs.existsSync(capacitorConfigPath)) {
    const capCfg = JSON.parse(fs.readFileSync(capacitorConfigPath, 'utf8'));
    if (typeof capCfg?.appId === 'string' && capCfg.appId.trim()) {
      appPackage = capCfg.appId.trim();
    }
  }
} catch {
  // Keep default package name
}

// 1. Configure AndroidManifest.xml (cleartext traffic + media/notification permissions + foreground media service)
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      /<application\b/,
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }

  if (!manifest.includes('.IsaiMediaService')) {
    manifest = manifest.replace(
      '</application>',
      `        <service
            android:name=".IsaiMediaService"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback" />
        <receiver
            android:name=".IsaiMediaButtonReceiver"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MEDIA_BUTTON" />
            </intent-filter>
        </receiver>
    </application>`
    );
  }

  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.WAKE_LOCK',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.MODIFY_AUDIO_SETTINGS',
  ];

  for (const perm of requiredPermissions) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '</manifest>',
        `    <uses-permission android:name="${perm}" />\n</manifest>`
      );
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml');
}

// 2. Write Native Android MediaSession + Lock-Screen Notification + Headphone Button Classes
const javaSrcDir = path.join(androidDir, 'app', 'src', 'main', 'java', ...appPackage.split('.'));
fs.mkdirSync(javaSrcDir, { recursive: true });

const mediaButtonReceiverJava = `package ${appPackage};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.view.KeyEvent;

public class IsaiMediaButtonReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) {
            return;
        }
        KeyEvent keyEvent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class)
                : intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
        if (keyEvent != null) {
            IsaiMediaService.handleMediaKeyEvent(context, keyEvent);
        }
    }
}
`;

const mediaServiceJava = `package ${appPackage};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;
import androidx.core.content.ContextCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class IsaiMediaService extends Service {
    private static final String CHANNEL_ID = "isai_playback_channel";
    private static final int NOTIF_ID = 4102;

    private static final String ACTION_UPDATE = "com.isaistream.app.action.UPDATE";
    private static final String ACTION_PREV = "com.isaistream.app.action.PREV";
    private static final String ACTION_TOGGLE = "com.isaistream.app.action.TOGGLE";
    private static final String ACTION_NEXT = "com.isaistream.app.action.NEXT";
    private static final String ACTION_STOP = "com.isaistream.app.action.STOP";

    private static final String EXTRA_TITLE = "title";
    private static final String EXTRA_ARTIST = "artist";
    private static final String EXTRA_ALBUM = "album";
    private static final String EXTRA_ARTWORK = "artworkUrl";
    private static final String EXTRA_PLAYING = "isPlaying";
    private static final String EXTRA_POS_MS = "positionMs";
    private static final String EXTRA_DUR_MS = "durationMs";

    private static volatile IsaiMediaService runningInstance = null;
    private static volatile String lastTitle = "IsaiStream";
    private static volatile String lastArtist = "Tamil Music";
    private static volatile String lastAlbum = "IsaiStream";
    private static volatile String lastArtworkUrl = "";
    private static volatile boolean lastIsPlaying = false;
    private static volatile long lastPositionMs = 0L;
    private static volatile long lastDurationMs = 0L;

    private static int headsetTapCount = 0;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static final Runnable headsetTapRunnable = () -> {
        int taps = headsetTapCount;
        headsetTapCount = 0;
        if (taps == 1) {
            emitAction(lastIsPlaying ? "pause" : "play", null);
        } else if (taps == 2) {
            emitAction("next", null);
        } else if (taps >= 3) {
            emitAction("previous", null);
        }
    };

    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean pausedByAudioFocus = false;
    private boolean hasStartedForeground = false;

    private final ExecutorService artExecutor = Executors.newSingleThreadExecutor();
    private String loadedArtworkUrl = "";
    private Bitmap loadedArtworkBitmap = null;

    private final AudioManager.OnAudioFocusChangeListener audioFocusListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            if (lastIsPlaying) {
                pausedByAudioFocus = true;
                emitAction("pause", null);
            }
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            if (pausedByAudioFocus) {
                pausedByAudioFocus = false;
                emitAction("play", null);
            }
        }
    };

    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                if (lastIsPlaying) {
                    emitAction("pause", null);
                }
            }
        }
    };

    public static void startOrUpdate(
            Context context,
            String title,
            String artist,
            String album,
            String artworkUrl,
            boolean isPlaying,
            long positionMs,
            long durationMs
    ) {
        lastTitle = title != null && !title.isEmpty() ? title : "IsaiStream";
        lastArtist = artist != null && !artist.isEmpty() ? artist : "Tamil Music";
        lastAlbum = album != null && !album.isEmpty() ? album : "IsaiStream";
        lastArtworkUrl = artworkUrl != null ? artworkUrl : "";
        lastIsPlaying = isPlaying;
        lastPositionMs = Math.max(0L, positionMs);
        lastDurationMs = Math.max(0L, durationMs);

        IsaiMediaService instance = runningInstance;
        if (instance != null) {
            mainHandler.post(instance::syncSessionAndNotification);
            return;
        }

        if (!isPlaying) {
            return;
        }

        Intent intent = new Intent(context, IsaiMediaService.class);
        intent.setAction(ACTION_UPDATE);
        intent.putExtra(EXTRA_TITLE, lastTitle);
        intent.putExtra(EXTRA_ARTIST, lastArtist);
        intent.putExtra(EXTRA_ALBUM, lastAlbum);
        intent.putExtra(EXTRA_ARTWORK, lastArtworkUrl);
        intent.putExtra(EXTRA_PLAYING, true);
        intent.putExtra(EXTRA_POS_MS, lastPositionMs);
        intent.putExtra(EXTRA_DUR_MS, lastDurationMs);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stopService(Context context) {
        lastIsPlaying = false;
        IsaiMediaService instance = runningInstance;
        if (instance != null) {
            mainHandler.post(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    instance.stopForeground(Service.STOP_FOREGROUND_REMOVE);
                } else {
                    instance.stopForeground(true);
                }
                instance.stopSelf();
            });
        } else {
            context.stopService(new Intent(context, IsaiMediaService.class));
        }
    }

    public static boolean handleMediaKeyEvent(Context context, KeyEvent event) {
        if (event == null || event.getAction() != KeyEvent.ACTION_DOWN) {
            return false;
        }
        int code = event.getKeyCode();
        switch (code) {
            case KeyEvent.KEYCODE_HEADSETHOOK:
                mainHandler.removeCallbacks(headsetTapRunnable);
                headsetTapCount += 1;
                if (headsetTapCount >= 3) {
                    headsetTapCount = 0;
                    emitAction("previous", null);
                } else {
                    mainHandler.postDelayed(headsetTapRunnable, 320);
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                emitAction(lastIsPlaying ? "pause" : "play", null);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                emitAction("play", null);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                emitAction("pause", null);
                return true;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                emitAction("next", null);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                emitAction("previous", null);
                return true;
            case KeyEvent.KEYCODE_MEDIA_STOP:
                emitAction("stop", null);
                return true;
            default:
                return false;
        }
    }

    private static void emitAction(String action, Double positionSec) {
        IsaiMediaPlugin.notifyMediaAction(action, positionSec);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        runningInstance = this;
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Now Playing Controls",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Playback controls on notification shade and lock screen");
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            notificationManager.createNotificationChannel(channel);
        }

        mediaSession = new MediaSession(this, "IsaiStreamMediaSession");
        mediaSession.setFlags(
                MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
        );

        Intent mediaBtnIntent = new Intent(Intent.ACTION_MEDIA_BUTTON);
        mediaBtnIntent.setComponent(new ComponentName(this, IsaiMediaButtonReceiver.class));
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent mediaBtnPi = PendingIntent.getBroadcast(this, 0, mediaBtnIntent, piFlags);
        mediaSession.setMediaButtonReceiver(mediaBtnPi);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent launchPi = PendingIntent.getActivity(this, 1, launchIntent, piFlags);
        mediaSession.setSessionActivity(launchPi);

        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                emitAction("play", null);
            }

            @Override
            public void onPause() {
                emitAction("pause", null);
            }

            @Override
            public void onSkipToNext() {
                emitAction("next", null);
            }

            @Override
            public void onSkipToPrevious() {
                emitAction("previous", null);
            }

            @Override
            public void onStop() {
                emitAction("stop", null);
            }

            @Override
            public void onSeekTo(long pos) {
                emitAction("seekto", pos / 1000.0);
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean onMediaButtonEvent(Intent mediaButtonIntent) {
                if (mediaButtonIntent != null) {
                    KeyEvent keyEvent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                            ? mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class)
                            : mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                    if (handleMediaKeyEvent(IsaiMediaService.this, keyEvent)) {
                        return true;
                    }
                }
                return super.onMediaButtonEvent(mediaButtonIntent);
            }
        });

        mediaSession.setActive(true);
        ContextCompat.registerReceiver(
                this,
                noisyReceiver,
                new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                ContextCompat.RECEIVER_EXPORTED
        );
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String action = intent.getAction();
            if (ACTION_PREV.equals(action)) {
                emitAction("previous", null);
            } else if (ACTION_TOGGLE.equals(action)) {
                emitAction(lastIsPlaying ? "pause" : "play", null);
            } else if (ACTION_NEXT.equals(action)) {
                emitAction("next", null);
            } else if (ACTION_STOP.equals(action)) {
                emitAction("stop", null);
            } else if (ACTION_UPDATE.equals(action)) {
                lastTitle = intent.getStringExtra(EXTRA_TITLE) != null ? intent.getStringExtra(EXTRA_TITLE) : lastTitle;
                lastArtist = intent.getStringExtra(EXTRA_ARTIST) != null ? intent.getStringExtra(EXTRA_ARTIST) : lastArtist;
                lastAlbum = intent.getStringExtra(EXTRA_ALBUM) != null ? intent.getStringExtra(EXTRA_ALBUM) : lastAlbum;
                lastArtworkUrl = intent.getStringExtra(EXTRA_ARTWORK) != null ? intent.getStringExtra(EXTRA_ARTWORK) : lastArtworkUrl;
                lastIsPlaying = intent.getBooleanExtra(EXTRA_PLAYING, lastIsPlaying);
                lastPositionMs = intent.getLongExtra(EXTRA_POS_MS, lastPositionMs);
                lastDurationMs = intent.getLongExtra(EXTRA_DUR_MS, lastDurationMs);
            }
        }

        syncSessionAndNotification();
        return START_NOT_STICKY;
    }

    private void requestAudioFocusIfPlaying() {
        if (audioManager == null) return;
        if (lastIsPlaying) {
            pausedByAudioFocus = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                            .setAudioAttributes(
                                    new AudioAttributes.Builder()
                                            .setUsage(AudioAttributes.USAGE_MEDIA)
                                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                            .build()
                            )
                            .setOnAudioFocusChangeListener(audioFocusListener)
                            .build();
                }
                audioManager.requestAudioFocus(focusRequest);
            } else {
                audioManager.requestAudioFocus(
                        audioFocusListener,
                        AudioManager.STREAM_MUSIC,
                        AudioManager.AUDIOFOCUS_GAIN
                );
            }
        }
    }

    private void syncSessionAndNotification() {
        if (mediaSession == null) return;

        requestAudioFocusIfPlaying();

        long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO
                | PlaybackState.ACTION_STOP;

        int pbState = lastIsPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        PlaybackState.Builder pbBuilder = new PlaybackState.Builder()
                .setActions(actions)
                .setState(
                        pbState,
                        lastPositionMs,
                        lastIsPlaying ? 1.0f : 0.0f,
                        SystemClock.elapsedRealtime()
                );
        mediaSession.setPlaybackState(pbBuilder.build());

        Bitmap art = resolveCurrentArtwork();
        MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, lastTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, lastArtist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, lastAlbum)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, lastDurationMs > 0 ? lastDurationMs : 0L);
        if (art != null) {
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        }
        mediaSession.setMetadata(metaBuilder.build());
        mediaSession.setActive(true);

        Notification notification = buildMediaNotification(art);
        if (lastIsPlaying || !hasStartedForeground) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                            NOTIF_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                } else {
                    startForeground(NOTIF_ID, notification);
                }
                hasStartedForeground = true;
            } catch (Exception ignored) {
                if (notificationManager != null) {
                    try {
                        notificationManager.notify(NOTIF_ID, notification);
                    } catch (Exception ignored2) {
                    }
                }
            }
        }
        if (!lastIsPlaying) {
            if (hasStartedForeground) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(Service.STOP_FOREGROUND_DETACH);
                } else {
                    stopForeground(false);
                }
            }
            if (notificationManager != null) {
                try {
                    notificationManager.notify(NOTIF_ID, notification);
                } catch (Exception ignored) {
                }
            }
        }

        if (lastArtworkUrl != null && !lastArtworkUrl.isEmpty() && !lastArtworkUrl.equals(loadedArtworkUrl)) {
            final String targetUrl = lastArtworkUrl;
            artExecutor.execute(() -> {
                Bitmap fetched = downloadBitmap(targetUrl);
                if (fetched != null && targetUrl.equals(lastArtworkUrl)) {
                    loadedArtworkUrl = targetUrl;
                    loadedArtworkBitmap = fetched;
                    mainHandler.post(this::syncSessionAndNotification);
                }
            });
        }
    }

    private Bitmap resolveCurrentArtwork() {
        if (lastArtworkUrl != null && lastArtworkUrl.equals(loadedArtworkUrl) && loadedArtworkBitmap != null) {
            return loadedArtworkBitmap;
        }
        int iconRes = getApplicationInfo().icon != 0
                ? getApplicationInfo().icon
                : android.R.drawable.ic_media_play;
        return BitmapFactory.decodeResource(getResources(), iconRes);
    }

    private Bitmap downloadBitmap(String rawUrl) {
        if (rawUrl == null || !(rawUrl.startsWith("http://") || rawUrl.startsWith("https://"))) {
            return null;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL(rawUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(4500);
            conn.setInstanceFollowRedirects(true);
            conn.connect();
            if (conn.getResponseCode() >= 400) return null;
            try (InputStream is = conn.getInputStream()) {
                return BitmapFactory.decodeStream(is);
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    @SuppressWarnings("deprecation")
    private Notification buildMediaNotification(Bitmap art) {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent launchPi = PendingIntent.getActivity(this, 10, launchIntent, piFlags);

        Intent prevIntent = new Intent(this, IsaiMediaService.class).setAction(ACTION_PREV);
        PendingIntent prevPi = PendingIntent.getService(this, 11, prevIntent, piFlags);

        Intent toggleIntent = new Intent(this, IsaiMediaService.class).setAction(ACTION_TOGGLE);
        PendingIntent togglePi = PendingIntent.getService(this, 12, toggleIntent, piFlags);

        Intent nextIntent = new Intent(this, IsaiMediaService.class).setAction(ACTION_NEXT);
        PendingIntent nextPi = PendingIntent.getService(this, 13, nextIntent, piFlags);

        int smallIcon = getApplicationInfo().icon != 0
                ? getApplicationInfo().icon
                : android.R.drawable.ic_media_play;
        int playPauseIcon = lastIsPlaying
                ? android.R.drawable.ic_media_pause
                : android.R.drawable.ic_media_play;
        String playPauseLabel = lastIsPlaying ? "Pause" : "Play";

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        builder.setSmallIcon(smallIcon)
                .setLargeIcon(art)
                .setContentTitle(lastTitle)
                .setContentText(lastArtist)
                .setSubText(lastAlbum)
                .setContentIntent(launchPi)
                .setOngoing(lastIsPlaying)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(new Notification.Action.Builder(
                        android.R.drawable.ic_media_previous, "Previous", prevPi).build())
                .addAction(new Notification.Action.Builder(
                        playPauseIcon, playPauseLabel, togglePi).build())
                .addAction(new Notification.Action.Builder(
                        android.R.drawable.ic_media_next, "Next", nextPi).build())
                .setStyle(new Notification.MediaStyle()
                        .setMediaSession(mediaSession.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));

        return builder.build();
    }

    @Override
    public void onDestroy() {
        runningInstance = null;
        hasStartedForeground = false;
        try {
            unregisterReceiver(noisyReceiver);
        } catch (Exception ignored) {
        }
        if (audioManager != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
            } else {
                audioManager.abandonAudioFocus(audioFocusListener);
            }
        }
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        artExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
`;

const mediaPluginJava = `package ${appPackage};

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;

@CapacitorPlugin(
    name = "IsaiMedia",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class IsaiMediaPlugin extends Plugin {
    private static WeakReference<IsaiMediaPlugin> activePlugin = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePlugin = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (activePlugin.get() == this) {
            activePlugin.clear();
        }
        super.handleOnDestroy();
    }

    public static void notifyMediaAction(String action, Double positionSec) {
        IsaiMediaPlugin plugin = activePlugin.get();
        if (plugin == null) return;
        JSObject payload = new JSObject();
        payload.put("action", action);
        if (positionSec != null) {
            payload.put("positionSec", positionSec);
        }
        plugin.notifyListeners("mediaAction", payload);
    }

    private JSObject buildPermissionPayload() {
        JSObject res = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean granted = ContextCompat.checkSelfPermission(
                    getContext(),
                    Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                res.put("granted", true);
                res.put("state", "granted");
            } else {
                PermissionState permState = getPermissionState("notifications");
                res.put("granted", false);
                res.put("state", permState == PermissionState.DENIED ? "denied" : "prompt");
            }
            return res;
        }
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        boolean enabled = Build.VERSION.SDK_INT < Build.VERSION_CODES.N || nm == null || nm.areNotificationsEnabled();
        res.put("granted", enabled);
        res.put("state", enabled ? "granted" : "denied");
        return res;
    }

    @PluginMethod
    public void getNotificationStatus(PluginCall call) {
        call.resolve(buildPermissionPayload());
    }

    @PluginMethod
    public void requestNotificationAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve(buildPermissionPayload());
            return;
        }
        if (ContextCompat.checkSelfPermission(
                getContext(),
                Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildPermissionPayload());
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        call.resolve(buildPermissionPayload());
    }

    @PluginMethod
    public void updatePlaybackState(PluginCall call) {
        String title = call.getString("title", "IsaiStream");
        String artist = call.getString("artist", "Tamil Music");
        String album = call.getString("album", "IsaiStream");
        String artworkUrl = call.getString("artworkUrl", "");
        boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        double positionSec = call.getDouble("positionSec", 0.0);
        double durationSec = call.getDouble("durationSec", 0.0);

        IsaiMediaService.startOrUpdate(
                getContext(),
                title,
                artist,
                album,
                artworkUrl,
                isPlaying,
                Math.round(positionSec * 1000.0),
                Math.round(durationSec * 1000.0)
        );
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void clearNotification(PluginCall call) {
        IsaiMediaService.stopService(getContext());
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }
}
`;

const mainActivityJava = `package ${appPackage};

import android.os.Bundle;
import android.view.KeyEvent;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(IsaiMediaPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onStart() {
        super.onStart();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebSettings settings = this.bridge.getWebView().getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event != null) {
            int code = event.getKeyCode();
            boolean isMediaKey = code == KeyEvent.KEYCODE_HEADSETHOOK
                    || code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                    || code == KeyEvent.KEYCODE_MEDIA_PLAY
                    || code == KeyEvent.KEYCODE_MEDIA_PAUSE
                    || code == KeyEvent.KEYCODE_MEDIA_NEXT
                    || code == KeyEvent.KEYCODE_MEDIA_PREVIOUS
                    || code == KeyEvent.KEYCODE_MEDIA_STOP;
            if (isMediaKey) {
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    IsaiMediaService.handleMediaKeyEvent(this, event);
                }
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
`;

fs.writeFileSync(path.join(javaSrcDir, 'IsaiMediaButtonReceiver.java'), mediaButtonReceiverJava, 'utf8');
fs.writeFileSync(path.join(javaSrcDir, 'IsaiMediaService.java'), mediaServiceJava, 'utf8');
fs.writeFileSync(path.join(javaSrcDir, 'IsaiMediaPlugin.java'), mediaPluginJava, 'utf8');
fs.writeFileSync(path.join(javaSrcDir, 'MainActivity.java'), mainActivityJava, 'utf8');
console.log('Configured native IsaiMediaService, IsaiMediaPlugin, and MainActivity');

// 3. Configure Android Launcher Icon & Adaptive Background from public/app-icon.png
if (fs.existsSync(sourceLogoPng) && fs.existsSync(resDir)) {
  const bgColorXmlPath = path.join(resDir, 'values', 'ic_launcher_background.xml');
  if (fs.existsSync(bgColorXmlPath)) {
    fs.writeFileSync(
      bgColorXmlPath,
      '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#09090B</color>\n</resources>\n',
      'utf8'
    );
  }

  const hasConvert = (() => {
    try {
      execFileSync('convert', ['-version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  const writeResizedPng = (destPath, size, isAdaptiveForeground = false) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    if (hasConvert) {
      try {
        if (isAdaptiveForeground) {
          const innerSize = Math.round(size * 0.68);
          execFileSync(
            'convert',
            [
              sourceLogoPng,
              '-resize',
              `${innerSize}x${innerSize}`,
              '-gravity',
              'center',
              '-background',
              '#09090B',
              '-extent',
              `${size}x${size}`,
              destPath,
            ],
            { stdio: 'ignore' }
          );
        } else {
          execFileSync('convert', [sourceLogoPng, '-resize', `${size}x${size}`, destPath], {
            stdio: 'ignore',
          });
        }
        return;
      } catch {
        // Fallback to direct valid PNG copy
      }
    }
    fs.copyFileSync(sourceLogoPng, destPath);
  };

  const densities = [
    { dir: 'mipmap-mdpi', iconPx: 48, fgPx: 108 },
    { dir: 'mipmap-hdpi', iconPx: 72, fgPx: 162 },
    { dir: 'mipmap-xhdpi', iconPx: 96, fgPx: 216 },
    { dir: 'mipmap-xxhdpi', iconPx: 144, fgPx: 324 },
    { dir: 'mipmap-xxxhdpi', iconPx: 192, fgPx: 432 },
  ];

  for (const d of densities) {
    writeResizedPng(path.join(resDir, d.dir, 'ic_launcher.png'), d.iconPx, false);
    writeResizedPng(path.join(resDir, d.dir, 'ic_launcher_round.png'), d.iconPx, false);
    writeResizedPng(path.join(resDir, d.dir, 'ic_launcher_foreground.png'), d.fgPx, true);
  }
  console.log('Configured IsaiStream Android launcher icons');
}

// 4. Configure versionCode, versionName, and optional release signing in app/build.gradle
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  const runNum = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
  const safeRunNum = Number.isFinite(runNum) && runNum > 0 ? runNum : 1;

  gradle = gradle.replace(/\bversionCode\s+\d+/, `versionCode ${safeRunNum}`);
  gradle = gradle.replace(/\bversionName\s+"[^"]*"/, `versionName "1.0.${safeRunNum}"`);

  const keystorePath = process.env.ANDROID_KEYSTORE_PATH;
  const keystorePassword = process.env.ANDROID_KEYSTORE_PASSWORD;
  const keyAlias = process.env.ANDROID_KEY_ALIAS;
  const keyPassword = process.env.ANDROID_KEY_PASSWORD;

  if (
    keystorePath &&
    keystorePassword &&
    keyAlias &&
    keyPassword &&
    fs.existsSync(keystorePath) &&
    !gradle.includes('signingConfigs')
  ) {
    const escapedPath = keystorePath.replace(/\\/g, '/').replace(/"/g, '\\"');
    const signingBlock = `    signingConfigs {
        release {
            storeFile file("${escapedPath}")
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {`;

    gradle = gradle.replace(/\s*buildTypes\s*\{/, `\n${signingBlock}`);
    gradle = gradle.replace(
      /(release\s*\{[\s\S]*?minifyEnabled\s+\w+)/,
      '$1\n            signingConfig signingConfigs.release'
    );
    console.log('Configured release signing in app/build.gradle');
  }

  fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
  console.log(`Updated app/build.gradle (versionCode=${safeRunNum}, versionName=1.0.${safeRunNum})`);
}

// 5. Ensure gradlew is executable on Linux CI runners
if (fs.existsSync(gradlewPath)) {
  fs.chmodSync(gradlewPath, 0o755);
  console.log('Marked android/gradlew executable');
}
