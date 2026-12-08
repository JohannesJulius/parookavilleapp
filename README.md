# Parookaville Sets

A desktop app for macOS and Windows that finds Parookaville live sets on YouTube and lets you sort them into a timetable by year, day, stage and time.

## Run it

```
npm install
npm start
```

## Build an installer

- Windows: `npm run dist:win -- --publish never` creates an `.exe` installer in `dist/`. Build from a folder with a short path: the installer tool fails on very long Windows paths.
- macOS: `npm run dist:mac` creates a `.dmg` in `dist/` (run this on a Mac)

## How it works

1. **Inbox**: when the app starts (at most every 6 hours), it searches YouTube for Parookaville sets from every year since 2015. New videos land in the inbox. The app guesses the artist and year from each title, and you fill in the day, stage and start time. The end time is filled in from the video length. Press Enter or click "Add to timetable".
2. **Timetable**: choose a year and a day to see one column per stage. Click anywhere in a set block to start playing from that moment. "Tune in at" plays whatever was on at a given time on a given stage.
3. **Blank slots**: for sets that aren't on YouTube yet, click "＋ Blank slot" in the timetable, or double-click an empty spot in a stage column. If you leave the end time empty, the slot ends when the next slot on the same stage starts; the last slot of the night is 60 minutes long. When a video by that artist from that year later turns up in the inbox, its card offers to fill the slot.
4. **Player**: the "Festival time" clock shows what time it was at the festival at the current moment of the set. With "Stage radio" on, the next set on the same stage starts when the current one ends.
5. **Library**: a list of every sorted set, with filters and an edit option.
6. **My videos**: import your own festival videos (button or drag and drop). The app reads when each video was filmed from the video's metadata or its file name, works out the festival day (after midnight still counts as the night before), and you only enter the stage. It then shows which artist was playing at that moment, places the video on the timetable and keeps your videos sorted by day, stage and time. The files stay where they are; the app only remembers where they are.

## Updates

The installed app checks this repository's GitHub releases at start and every 4 hours, downloads a new version in the background and installs it when you restart (Settings → App updates, or the "Restart" button in the sidebar).

To publish a new version: raise `version` in `package.json`, run `npm run dist:win -- --publish never`, then create a GitHub release named `v<version>` with these three files from `dist/`: the `.exe`, the `.exe.blockmap` and `latest.yml`.

Most festival sets don't allow playback in YouTube's embedded player, so the app plays them on the regular YouTube watch page, trimmed down to just the video (see `player-main.js`). As a result, YouTube's normal ads can play before a set starts.

Your data is saved to `parookaville-sets.json` in the app's user data folder. You can export and import backups in Settings.
