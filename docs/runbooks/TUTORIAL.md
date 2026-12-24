# Runbook: the public tutorial at /tutorial (SaaS)

Status: the first-time steps below were run on the production server on 24 December 2026, when the version with `/tutorial` went live (`d69ad5a`). The tutorial there is build `4daa84d869e2`, in `/var/www/smartcare-tutorial-4daa84d869e2`. **"Replacing the tutorial later" has not been run on the production server yet.** Use this page together with [`GO-LIVE.md`](GO-LIVE.md): section 4, and steps D1 and D5 there, check the tutorial at every new version.

## What it is

- `/tutorial` plays a walkthrough of the product. A red Tutorial button on the public header and on the sign-in screen leads to it. On SaaS the button is always shown.
- The tutorial is a folder of generated files (`index.html`, `tours.js`, `build.json`, `a/001.webp` ...), about 80 MB. It is **not in the repository and not in the build**. The developer builds it and gives you the folder.
- The app reads the folder named by `TUTORIAL_DIR` in the settings file (`.env.local`) of the running version.
- The app serves nothing from the folder unless `build.json` lists it with exactly that content, and serves the page only when the whole folder matches the list. Until then `/tutorial` answers 404 with "The tutorial is not available right now". The rest of the site is not affected.

So a version with the Tutorial button must not go live before the folder is on the server and `TUTORIAL_DIR` is in its settings file. Otherwise the button leads to "not available".

## First time: with the version that adds the button

**Done on 24 December 2026.** A later version gets the `TUTORIAL_DIR` line with its copy of the live settings file. Steps 2 and 3 are needed again when that copy has no line: `GO-LIVE.md` D1 checks this at every new version, and it happens after a way back to a version from before 24 December, whose settings file has no such line.

Do this inside `GO-LIVE.md` section 4, step 5, after the settings file (D1) and before `sc_deploy`.

- [ ] 1. Copy the tutorial folder to the server, **outside** every release folder, under a name that carries the build id (the `id` in its `build.json`), for example `/var/www/smartcare-tutorial-4daa84d869e2`. The user the app runs as must be able to read it.
- [ ] 2. Check the copy `[tested]` on a development PC and on the VPS. Replace the path with yours:

```
node -e 'const fs=require("fs"),c=require("crypto"),d=process.argv[1],m=JSON.parse(fs.readFileSync(d+"/build.json","utf8"));let bad=0;for(const[n,h]of Object.entries(m.files)){let g="missing";try{g=c.createHash("sha1").update(fs.readFileSync(d+"/"+n)).digest("hex")}catch{}if(g!==h){bad++;console.log("WRONG",n)}}console.log(bad?"NOT COMPLETE: "+bad+" file(s)":"OK: "+Object.keys(m.files).length+" files, build "+m.id)' /var/www/smartcare-tutorial-4daa84d869e2
```

Good: one line starting `OK:`. `WRONG <name>` or `NOT COMPLETE` means the copy is not finished or a file was damaged on the way: copy again. An error that ends in `no such file or directory` and names `build.json` means the folder name is wrong, or the folder has no `build.json`: check the name, or copy the folder again.

- [ ] 3. Add the folder to the NEW version's settings file, then look at it. Use the folder that `GO-LIVE.md` names in "Where things stand", row "Tutorial files". Good: exactly one line. `[tested]` on the VPS. If a `TUTORIAL_DIR=` line is already there, change that line by hand and do not run the first command: with two lines the app uses the last one (tried on a development PC only).

```
printf '\nTUTORIAL_DIR=/var/www/smartcare-tutorial-4daa84d869e2\n' >> "$ENV_NEW"
grep -n '^TUTORIAL_DIR=' "$ENV_NEW"
```

D1 copies the live settings file for every later version, so the line comes along as long as the live version has it (see the note at the top of this section). D1 checks it each time.

- [ ] 4. After `sc_deploy`, add this to the first-minute checks (it is in `GO-LIVE.md` D5 too, with the public address). Good: `200`. `[tested]` on the live site, in both forms.

```
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$APP_PORT/tutorial"
```

`404` here: the site is fine, only the tutorial is not being served. See "If /tutorial says not available".

## Replacing the tutorial later

No new version of the app is needed.

- [ ] 1. Copy the new folder beside the old one, under its own build id. Check it as in step 2 above.
- [ ] 2. In the settings file of the version that runs now, change the `TUTORIAL_DIR=` line to the new folder. `sc_setenv` does not change this setting; edit the line by hand and keep a copy of the file first.
- [ ] 3. `sc_restart`, then the `curl` check above. Good: `200`. The old tutorial answers `200` too, so also ask for the NEW build by its id (the `id` in the new folder's `build.json`):

```
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$APP_PORT/tutorial/tours.js?v=<the new build id>"
```

Good: `200`. `404`: the app still reads another folder. Look at the line again (it must be in the running version's file, once), then `sc_restart`. This form is `[tested]` on the live site with the build of 24 December (`200`) and with a wrong id (`404`).
- [ ] 4. Keep the old folder as long as the settings file of any version you keep still names it: a way back to that version would otherwise show "not available". This prints only the tutorial lines of all kept versions:

```
grep -H '^TUTORIAL_DIR=' /var/www/smart-care-*/.env.local
```

- [ ] 5. In `GO-LIVE.md` change the folder name in "Where things stand" (row "Tutorial files"), in "What is left to do" and in the table of section 3. On this page change it in the Status line at the top and in the commands of "First time", steps 2 and 3.

Copying the new files over the old folder also works, in any order. From the first replaced file until the copy is complete `/tutorial` answers "not available", and it comes back by itself when the folder matches `build.json`. A page that a visitor already has open shows "This screen is still loading" until they reload.

## If /tutorial says "not available"

1. Run the tutorial check of `GO-LIVE.md`, step D1 (after a switch, `$ENV_NEW` is the running version's file). It answers: is the line there, once, and does the folder exist? No line: add it ("First time", step 3), then `sc_restart`. Two lines: the app uses the last one; remove the other. Not set, the app looks for a folder `tutorial-files` in its working directory (normally the release folder).
2. Run the check from step 2 on that folder. Anything but `OK:` is the reason.
3. Was the app restarted after the settings file changed? A changed setting needs `sc_restart`. Changed files in the folder do not.
4. Can the user the app runs as read the folder and its files?

## Taking the tutorial away

Removing the folder or the setting makes `/tutorial` answer "not available"; the button stays. To remove the button, a new version of the app is needed.

## Single-firm edition

A single-firm install has no tutorial and no button; `/tutorial` answers a plain 404. Nothing to do.
