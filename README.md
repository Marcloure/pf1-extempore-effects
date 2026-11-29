# PF1 Extempore Effects

A Foundry VTT v13 module for the Pathfinder 1e system. Allows turning any chat message into a temporary Buff with a right-click.

Inspired by [pf2E Extempore Effects](https://github.com/shemetz/pf2e-extempore-effects).

## What it does

- Adds a buff (type *Temporary*) to every **selected token's actor**. If no token is selected, it goes to the user's assigned character.
- The buff's **description is the message content**.
- A **Source** line sits at the top of the description. It links the originating item, the actor who posted the message, and the original time.
- **Duration** is filled in automatically when the message comes from an item with a duration: spells, features, consumables etc.
- The source is also stored in `flags["pf1-extempore-effects"].source`, which holds the message, item and actor UUIDs, the speaker, the author and a timestamp.

<img width="1264" height="1060" alt="pf1-extempore-effects" src="https://github.com/user-attachments/assets/1ddcd51a-66cf-4e73-b08c-aba0ce549353" />

## Settings

- **Activate buffs on creation** (world, default on)
- **Open buff sheet after creation** (client, default off)
- **GM only** (world, default off)

## Macro API

```js
game.modules.get('pf1-extempore-effects').api.createExtemporeBuff(game.messages.contents.at(-1))
```

## Installation

In Foundry: **Add-on Modules → Install Module**, and paste this manifest URL:

```
https://github.com/Marcloure/pf1-extempore-effects/releases/latest/download/module.json
```

## License

Released under the [MIT License](LICENSE).
