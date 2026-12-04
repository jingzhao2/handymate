# Using HandyMate on Your iPhone

Your phone is the camera during a repair, so HandyMate needs to run on the
phone — not just on the Mac. This guide sets that up once. After that, using
it is just: open one link on your phone and tap **Call HandyMate**.

## Why a special setup is needed

Your phone can already open `http://192.168.86.42:3000` (your Mac's address on
your home Wi-Fi) and the page loads fine. But browsers only allow camera and
microphone access on **secure (HTTPS) pages** — an address starting with
`http://` on your local network doesn't count, so the camera stays blocked
even though the page looks normal. The fix is to give your Mac a real HTTPS
address. **Tailscale** does that for free, and it also means HandyMate works
even if you're not on your home Wi-Fi.

## One-time setup

### 1. Install Tailscale on both devices

- **Mac:** download Tailscale from https://tailscale.com/download (or the Mac
  App Store), install it, and sign in with your Google account
  (zhaojing08@gmail.com).
- **iPhone:** install **Tailscale** from the App Store, open it, and sign in
  with the same Google account. Allow the VPN configuration when it asks —
  that's how it connects securely to your Mac.

Both devices should now show up in Tailscale as online.

### 2. Find your Mac's Tailscale name

On the Mac, click the Tailscale icon in the menu bar. Your Mac will have a
name like:

```
jings-macbook-air.tailXXXXXX.ts.net
```

Write this name down — you'll use it in the next steps wherever you see
`<machine>.<tailnet>.ts.net` below.

### 3. Tell Tailscale to serve HandyMate over HTTPS

In the Terminal tab you use for HandyMate (a new tab is fine), run these two
commands:

```
tailscale serve --bg --https=443 http://localhost:3000
tailscale serve --bg --https=8443 http://localhost:8080
```

The first gives the app itself an HTTPS address. The second does the same
for the behind-the-scenes connection (port 8080) that carries the voice and
video during a call. These settings survive reboots.

### 4. Point the app at the new addresses

Open `frontend/.env.local` in your HandyMate folder and add these two lines
(keep your existing Firebase lines — just add these below them), using your
Mac's real Tailscale name from step 2:

```
NEXT_PUBLIC_WS_URL=wss://<machine>.<tailnet>.ts.net:8443
NEXT_PUBLIC_API_URL=https://<machine>.<tailnet>.ts.net:8443
```

Example with a made-up name:

```
NEXT_PUBLIC_WS_URL=wss://jings-macbook-air.tail1234ab.ts.net:8443
NEXT_PUBLIC_API_URL=https://jings-macbook-air.tail1234ab.ts.net:8443
```

### 5. Restart the app so it picks up the change

- **Backend tab:** Control + C, then `node server.js`
- **Frontend tab:** Control + C, then `npm run dev`

## Every time you use it on your phone

1. Make sure the Mac is awake with the backend and frontend running, and
   Tailscale is on (on both the Mac and the iPhone).
2. On your iPhone, open Safari and go to:

   ```
   https://<machine>.<tailnet>.ts.net
   ```

   (your Mac's Tailscale name, nothing after it)
3. Sign in with Google if asked.
4. Tap **Call HandyMate** and tap **Allow** when the phone asks for camera
   and microphone access.
5. Prop the phone up facing your work area. During a call the screen now
   stays awake on its own, and you can flip between the front and back
   cameras with the button in the top-right of the video.

**Tip:** after the page loads the first time, tap the Share button in Safari
and choose **Add to Home Screen**. HandyMate then gets its own icon and opens
full-screen like a regular app.

## If something doesn't work

- **Page won't load on the phone:** check Tailscale is switched on on the
  iPhone (open the Tailscale app — it should say Connected) and on the Mac.
- **Camera or microphone blocked:** the address in Safari must start with
  `https://` and be the Tailscale name. If you opened the `192.168...`
  address instead, the camera will stay blocked — use the Tailscale one.
- **"Backend not reachable" or the call won't connect:** the backend tab on
  the Mac must be running (`node server.js`), and both `tailscale serve`
  commands from step 3 must have been run once.
