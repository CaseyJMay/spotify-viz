#!/usr/bin/env python3
"""A stand-in for the Spotify desktop app's MPRIS interface on the session bus.

Mirrors what Spotify for Linux exposes: org.mpris.MediaPlayer2.spotify with
Metadata (xesam:title/artist/album, mpris:artUrl, mpris:length, mpris:trackid),
PlaybackStatus, and Position stuck at 0 (Spotify doesn't report it).
Next switches songs; PlayPause toggles. Logs every call to stdout.
"""
import dbus, dbus.service, dbus.mainloop.glib
from gi.repository import GLib

TRACKS = [
    ("spotify:track:1", "Titanium", ["David Guetta", "Sia"], "Nothing but the Beat", 245000000),
    ("spotify:track:2", "Summers Up", ["Test Artist"], "Test Album", 201000000),
]
ART = "https://i.scdn.co/image/ab67616d0000b273bdf4f2f0e19c1c1f2b6c5a8e"
IFACE = "org.mpris.MediaPlayer2.Player"

class Player(dbus.service.Object):
    def __init__(self, bus):
        super().__init__(bus, "/org/mpris/MediaPlayer2")
        self.index, self.status = 0, "Playing"

    def metadata(self):
        tid, title, artists, album, length = TRACKS[self.index]
        return dbus.Dictionary({
            "mpris:trackid": dbus.String(tid), "xesam:title": dbus.String(title),
            "xesam:artist": dbus.Array(artists, signature="s"), "xesam:album": dbus.String(album),
            "mpris:artUrl": dbus.String(ART), "mpris:length": dbus.UInt64(length),
        }, signature="sv")

    def props(self):
        return {"PlaybackStatus": dbus.String(self.status), "Metadata": self.metadata(),
                "Position": dbus.Int64(0), "CanGoNext": True, "CanGoPrevious": True, "CanPlay": True, "CanPause": True}

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="ss", out_signature="v")
    def Get(self, iface, prop):
        if iface == "org.mpris.MediaPlayer2": return {"Identity": "Spotify", "DesktopEntry": "spotify"}[prop]
        return self.props()[prop]

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, iface):
        if iface == "org.mpris.MediaPlayer2": return {"Identity": "Spotify", "DesktopEntry": "spotify"}
        return self.props()

    @dbus.service.signal(dbus.PROPERTIES_IFACE, signature="sa{sv}as")
    def PropertiesChanged(self, iface, changed, invalidated): pass

    def changed(self):
        print(f"[fake-spotify] {self.status} {TRACKS[self.index][1]}", flush=True)
        self.PropertiesChanged(IFACE, {"PlaybackStatus": self.status, "Metadata": self.metadata()}, [])

    @dbus.service.method(IFACE)
    def PlayPause(self):
        print("[fake-spotify] call PlayPause", flush=True)
        self.status = "Paused" if self.status == "Playing" else "Playing"; self.changed()

    @dbus.service.method(IFACE)
    def Next(self):
        print("[fake-spotify] call Next", flush=True)
        self.index = (self.index + 1) % len(TRACKS); self.changed()

    @dbus.service.method(IFACE)
    def Previous(self):
        print("[fake-spotify] call Previous", flush=True)
        self.index = (self.index - 1) % len(TRACKS); self.changed()

dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
name = dbus.service.BusName("org.mpris.MediaPlayer2.spotify", bus)
player = Player(bus)
print("[fake-spotify] on the session bus", flush=True)
GLib.MainLoop().run()
