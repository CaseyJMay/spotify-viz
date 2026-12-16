# A Linux desktop for smoke-testing the VizJam Linux build headlessly:
# a virtual display (Xvfb), a PulseAudio server with a null output, a session
# D-Bus, and Python to play a test beat and stand in for Spotify (MPRIS).
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xauth dbus dbus-x11 pulseaudio pulseaudio-utils \
      libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libxss1 libxtst6 libatk-bridge2.0-0t64 \
      libdrm2 libxkbcommon0 libxshmfence1 libsecret-1-0 libnotify4 libappindicator3-1 \
      python3 python3-dbus python3-gi gir1.2-glib-2.0 ca-certificates fonts-dejavu-core \
      imagemagick x11-apps xdotool \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /test
