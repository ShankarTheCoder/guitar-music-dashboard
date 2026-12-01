package com.guitarplay.app;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

public final class LocalMusicService extends MediaSessionService {
    private ExoPlayer player;
    private MediaSession session;
    private SharedPreferences prefs;
    private Uri previous;
    private boolean canRestore;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable checkpoint = new Runnable() {
        @Override public void run() {
            save();
            if (player.isPlaying()) handler.postDelayed(this, 2000);
        }
    };

    static MediaItem item(Uri uri, String title) {
        return new MediaItem.Builder().setMediaId(java.util.UUID.randomUUID().toString()).setUri(uri)
            .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).build()).build();
    }

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("local_music", MODE_PRIVATE);
        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(MediaStreams.sources(this))
            .setAudioAttributes(AudioAttributes.DEFAULT, true)
            .setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_NETWORK).build();
        String last = prefs.getString("uri", null);
        if (last != null) {
            previous = Uri.parse(last);
            canRestore = true;
            player.setMediaItem(item(previous, prefs.getString("title", "Media")),
                prefs.getLong("position", 0));
        }
        player.addListener(new Player.Listener() {
            @Override public void onEvents(Player source, Player.Events events) {
                handler.removeCallbacks(checkpoint);
                checkpoint.run();
            }
        });
        Intent open = new Intent(this, LocalMusicActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        session = new MediaSession.Builder(this, player)
            .setSessionActivity(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .build();
    }

    private void save() {
        MediaItem current = player.getCurrentMediaItem();
        if (current == null || current.localConfiguration == null) return;
        Uri uri = current.localConfiguration.uri;
        if (!uri.equals(previous)) {
            if (previous != null && "content".equals(previous.getScheme())) {
                try { getContentResolver().releasePersistableUriPermission(previous, Intent.FLAG_GRANT_READ_URI_PERMISSION); }
                catch (SecurityException ignored) { }
            }
            previous = uri;
            canRestore = !"content".equals(uri.getScheme());
            for (android.content.UriPermission grant : getContentResolver().getPersistedUriPermissions()) {
                if (grant.isReadPermission() && uri.equals(grant.getUri())) canRestore = true;
            }
            if (!canRestore) prefs.edit().clear().apply();
        }
        if (!canRestore) return;
        long position = player.getPlaybackState() == Player.STATE_ENDED || player.isCurrentMediaItemLive()
            ? 0 : player.getCurrentPosition();
        CharSequence title = current.mediaMetadata.title;
        prefs.edit().putString("uri", uri.toString())
            .putString("title", title == null ? "Media" : title.toString())
            .putLong("position", Math.max(0, position)).apply();
    }

    @Override public MediaSession onGetSession(MediaSession.ControllerInfo controller) {
        return controller.isTrusted() || getPackageName().equals(controller.getPackageName()) ? session : null;
    }

    @Override public void onDestroy() {
        save();
        handler.removeCallbacksAndMessages(null);
        session.release();
        player.release();
        super.onDestroy();
    }
}
