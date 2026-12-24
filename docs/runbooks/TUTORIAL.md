# Runbook: the public tutorial at /tutorial (SaaS)

Status: written 24 December 2026 with the change that adds `/tutorial`. **Not yet run on the production server.** The folder check below is `[tested]` on a development PC only. Use it together with [`GO-LIVE.md`](GO-LIVE.md) section 4; that checklist has no tutorial step yet.

## What it is

- `/tutorial` plays a walkthrough of the product. A red Tutorial button on the public header and on the sign-in screen leads to it. On SaaS the button is always shown.
- The tutorial is a folder of generated files (`index.html`, `tours.js`, `build.json`, `a/001.webp` ...), about 80 MB. It is **not in the repository and not in the build**. The developer builds it and gives you the folder.
- The app reads the folder named by `TUTORIAL_DIR` in the settings file (`.env.local`) of the running version.
- The app serves nothing from the folder unless `build.json` lists it with exactly that content, and serves the page only when the whole folder matches the list. Until then `/tutorial` answers 404 with "The tutorial is not available right now". The rest of the site is not affected.

So a version with the Tutorial button must not go live before the folder is on the server and `TUTORIAL_DIR` is in its settings file. Otherwise the button leads to "not available".

## First time: with the version that adds the button

Do this inside `GO-LIVE.md` section 4, step 5, after the settings file (D1) and before `sc_deploy`.

- [ ] 1. Copy the tutorial folder to the server, **outside** every release folder, under a name that carries the build id (the `id` in its `build.json`), for example `/var/www/smartcare-tutorial-4daa84d869e2`. The user the app runs as must be able to read it.
- [ ] 2. Check the copy `[tested]` on a development PC. Replace the path with yours:

```
node -e 'const fs=require("fs"),c=require("crypto"),d=process.argv[1],m=JSON.parse(fs.readFileSync(d+"/build.json","utf8"));let bad=0;for(const[n,h]of Object.entries(m.files)){let g="missing";try{g=c.createHash("sha1").update(fs.readFileSync(d+"/"+n)).digest("hex")}catch{}if(g!==h){bad++;console.log("WRONG",n)}}console.log(bad?"NOT COMPLETE: "+bad+" file(s)":"OK: "+Object.keys(m.files).length+" files, build "+m.id)' /var/www/smartcare-tutorial-4daa84d869e2
```

Good: one line starting `OK:`. `WRONG <name>` or `NOT COMPLETE` means the copy is not finished or a file was damaged on the way: copy again.

- [ ] 3. Add the folder to the NEW version's settings file, then look at it. Good: exactly one line.

```
printf '\nTUTORIAL_DIR=/var/www/smartcare-tutorial-4daa84d869e2\n' >> "$ENV_NEW"
grep -n '^TUTORIAL_DIR=' "$ENV_NEW"
```

D1 copies the live settings file for every later version, so the line comes along from then on.

- [ ] 4. After `sc_deploy`, add this to the first-minute checks. Good: `200`.

```
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$APP_PORT/tutorial"
```

`404` here: the site is fine, only the tutorial is not being served. See "If /tutorial says not available".

## Replacing the tutorial later

No new version of the app is needed.

- [ ] 1. Copy the new folder beside the old one, under its own build id. Check it as in step 2 above.
- [ ] 2. In the settings file of the version that runs now, change the `TUTORIAL_DIR=` line to the new folder. `sc_setenv` does not change this setting; edit the line by hand and keep a copy of the file first.
- [ ] 3. `sc_restart`, then the `curl` check above. Good: `200`.
- [ ] 4. Keep the old folder for a few days, then remove it.

Copying the new files over the old folder also works, in any order. From the first replaced file until the copy is complete `/tutorial` answers "not available", and it comes back by itself when the folder matches `build.json`. A page that a visitor already has open shows "This screen is still loading" until they reload.

## If /tutorial says "not available"

1. `grep -n '^TUTORIAL_DIR=' <settings file of the running version>`: is the line there, once, and does the folder exist? Not set, the app looks for a folder `tutorial-files` in its working directory (normally the release folder).
2. Run the check from step 2 on that folder. Anything but `OK:` is the reason.
3. Was the app restarted after the settings file changed? A changed setting needs `sc_restart`. Changed files in the folder do not.
4. Can the user the app runs as read the folder and its files?

## Taking the tutorial away

Removing the folder or the setting makes `/tutorial` answer "not available"; the button stays. To remove the button, a new version of the app is needed.

## Single-firm edition

A single-firm install has no tutorial and no button; `/tutorial` answers a plain 404. Nothing to do.
