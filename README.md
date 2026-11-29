# PF1 Extempore Effects

A Foundry VTT v13 module for the Pathfinder 1e system. It works like *pf2E Extempore Effects*: right-click any chat message and choose **Extempore Buff** to turn it into a temporary Buff.

## What it does

- Adds a buff (type *Temporary*) to every **selected token's actor**. If no token is selected, it goes to your assigned character.
- The buff's **description is the message content**, without its chat-card buttons. If the message has flavor text and isn't an item card, the flavor is included too.
- A **Source** line sits at the top of the description. It links the originating item (item cards) and the actor who posted the message, and gives the time it was posted.
- The buff's name and icon come from the item card when there is one. Otherwise the name comes from the message's flavor or first heading.
- **Duration** is filled in automatically when the message comes from an item with a duration: spells, features, consumables and anything else with an action. It uses the card's action, or the item's first action that has a duration. The formula is resolved when the buff is created, using the caster's roll data and the caster level the card was cast at, so `10 * @cl` cast at CL 5 becomes `50`. Days become hours. Instantaneous, permanent, special, "see text", month and year durations are left blank. Buff cards copy their own duration.
- Unidentified items aren't revealed to players: they see the card's unidentified name and get no link to the item.
- The source is also stored in `flags["pf1-extempore-effects"].source`, which holds the message, item and actor UUIDs, the speaker, the author and a timestamp.

## Settings

- **Activate buffs on creation** (world, default on)
- **Open buff sheet after creation** (client, default off): useful for setting a duration or changes right away.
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
