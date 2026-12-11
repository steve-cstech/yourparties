const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')
const config = getDefaultConfig(__dirname)
// The app bundles limits.ts, item-icons.ts, templates.ts, motion.ts, undo-queue.ts,
// dietary.ts, enough.ts, date-vote-text.ts and time-zones.ts from the web's src/lib
// (test/unit/app-shared-modules.test.ts keeps them free of runtime imports). Watch
// only that folder: the repo root would have Metro crawl the web app's node_modules.
config.watchFolders = [path.resolve(__dirname, '../src/lib')]
module.exports = config
