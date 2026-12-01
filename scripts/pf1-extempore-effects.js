const MODULE_ID = 'pf1-extempore-effects';

const localize = (key) => game.i18n.localize(`${MODULE_ID}.${key}`);
const format = (key, data) => game.i18n.format(`${MODULE_ID}.${key}`, data);

Hooks.once('init', () => {
  game.settings.register(MODULE_ID, 'activate', {
    name: localize('settings.activate.name'),
    hint: localize('settings.activate.hint'),
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'openSheet', {
    name: localize('settings.openSheet.name'),
    hint: localize('settings.openSheet.hint'),
    scope: 'client',
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(MODULE_ID, 'gmOnly', {
    name: localize('settings.gmOnly.name'),
    hint: localize('settings.gmOnly.hint'),
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
  });
});

/** v13 passes an HTMLElement; older versions a jQuery object. */
const getMessage = (li) => {
  if (li instanceof jQuery) {
    li = li[0];
  }
  return game.messages.get(li?.dataset?.messageId);
};

const stripHTML = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html ?? '';
  return div.textContent.trim();
};

/** Message content with interactive bits (buttons, scripts) removed. */
const cleanContent = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html ?? '';
  div
    .querySelectorAll('script, button, .card-buttons, .chat-buttons')
    .forEach((el) => el.remove());
  return div.innerHTML.trim();
};

/** The item a message came from, if any (owned item card, or a UUID origin). */
const getSourceItem = (message) => {
  try {
    const item = message.itemSource;
    if (item) {
      return item;
    }
  } catch (e) {
    /* ignore */
  }
  return null;
};

/** Whether the item on the card is unidentified (so its real name/link must not leak to players). */
const isHiddenItem = (message) => {
  return message.system?.item?.identified === false && !game.user.isGM;
};

/** Item name as shown on the card (respects identification). */
const getCardItemName = (message, item) => {
  return message.system?.item?.name || item?.name;
};

/** Units a buff can hold, plus conversions for longer units. */
const UNIT_CONVERSION = {
  turn: { units: 'turn', mult: 1 },
  round: { units: 'round', mult: 1 },
  minute: { units: 'minute', mult: 1 },
  hour: { units: 'hour', mult: 1 },
  day: { units: 'hour', mult: 24 },
};

/** The action whose duration applies: the card's action, else the first item action with a duration. */
const getSourceAction = (message, item) => {
  try {
    const action = message.actionSource;
    if (action?.duration?.units) {
      return action;
    }
  } catch (e) {
    /* ignore */
  }

  const actions = item?.actions?.contents ?? [...(item?.actions ?? [])];
  return actions.find((a) => UNIT_CONVERSION[a.duration?.units]) ?? null;
};

/**
 * Work out a buff duration ({ value, units }) from the message's item.
 * The formula is resolved now with the caster's roll data (using the CL the card was cast at),
 * since inside a buff @cl would refer to the buff's own level.
 */
const getBuffDuration = async (message, item) => {
  if (!item) {
    return null;
  }

  // Source is itself a buff: copy its duration as-is
  if (item.type === 'buff') {
    const { value, units, end } = item.system.duration ?? {};
    if (!units) {
      return null;
    }
    return { value: value ?? '', units, end: end ?? '' };
  }

  const action = getSourceAction(message, item);
  const duration = action?.duration;
  const conversion = UNIT_CONVERSION[duration?.units];

  // inst, perm, spec, seeText, month, year, none
  if (!conversion) {
    return null;
  }

  if (conversion.units === 'turn') {
    return { value: '1', units: 'turn' };
  }

  const formula = `${duration.value ?? ''}`.trim();
  if (!formula) {
    return null;
  }

  const rollData = action.getRollData?.() ?? item.getRollData?.() ?? {};

  const cardCL = message.system?.config?.cl;
  if (Number.isFinite(cardCL)) {
    rollData.cl = cardCL;
  }

  const cardSL = message.system?.config?.sl;
  if (Number.isFinite(cardSL)) {
    rollData.sl = cardSL;
  }

  let total;
  try {
    const roll = await pf1.dice.RollPF.safeRoll(formula, rollData);
    total = roll?.total;
  } catch (e) {
    console.warn(`${MODULE_ID} | could not evaluate duration "${formula}"`, e);
  }

  if (!Number.isFinite(total) || total <= 0) {
    return null;
  }

  return {
    value: `${Math.floor(total * conversion.mult)}`,
    units: conversion.units,
  };
};

const getBuffName = (message, item) => {
  const itemName = getCardItemName(message, item);
  if (itemName) {
    return itemName;
  }

  const flavor = stripHTML(message.flavor);
  if (flavor) {
    return flavor.slice(0, 100);
  }

  const div = document.createElement('div');
  div.innerHTML = message.content ?? '';
  const heading = div.querySelector('.item-name, h1, h2, h3, h4, header');
  const headingText = heading?.textContent.trim();
  if (headingText) {
    return headingText.slice(0, 100);
  }

  const alias = message.alias || message.speaker?.alias;
  if (alias) {
    return `${alias}: ${localize('defaultName')}`;
  }
  return localize('defaultName');
};

const buildSourceBlock = (message, item) => {
  const speakerActor = ChatMessage.getSpeakerActor(message.speaker);
  let speakerName;
  if (speakerActor) {
    speakerName = `@UUID[${speakerActor.uuid}]{${speakerActor.name}}`;
  } else {
    speakerName = message.alias || message.author?.name || '?';
  }

  const itemName = getCardItemName(message, item);
  let what = localize('sourceMessage');
  if (item && !isHiddenItem(message)) {
    what = `@UUID[${item.uuid}]{${itemName}}`;
  } else if (itemName) {
    what = itemName;
  }

  const when = new Date(message.timestamp).toLocaleString();

  return (
    '<p class="pf1-extempore-source">' +
    `<strong>${localize('source')}:</strong> ${what}` +
    ` — ${localize('postedBy')} ${speakerName} (${when})` +
    '</p>'
  );
};

const createExtemporeBuff = async (message) => {
  // Targets: controlled tokens, falling back to the user's assigned character
  let actors = canvas.tokens?.controlled.map((t) => t.actor).filter((a) => a) ?? [];
  if (!actors.length && game.user.character) {
    actors = [game.user.character];
  }
  actors = [...new Set(actors)];
  if (!actors.length) {
    return ui.notifications.warn(localize('errorNoTargets'));
  }

  const item = getSourceItem(message);
  const speakerActor = ChatMessage.getSpeakerActor(message.speaker);

  let body = cleanContent(message.content);
  const flavor = message.flavor?.trim();
  if (flavor && !item) {
    body = `<p><em>${flavor}</em></p>${body}`;
  }

  const defaultImg =
    Item.implementation.getDefaultArtwork?.({ type: 'buff' })?.img ?? 'icons/svg/aura.svg';

  const buffData = {
    name: getBuffName(message, item),
    type: 'buff',
    img: item?.img ?? defaultImg,
    system: {
      subType: 'temp',
      active: game.settings.get(MODULE_ID, 'activate'),
      level: item?.system?.level ?? 0,
      description: { value: buildSourceBlock(message, item) + body },
    },
    flags: {
      [MODULE_ID]: {
        source: {
          messageId: message.id,
          messageUuid: message.uuid,
          itemUuid: isHiddenItem(message) ? null : (item?.uuid ?? null),
          itemName: getCardItemName(message, item) ?? null,
          actorUuid: speakerActor?.uuid ?? null,
          speakerAlias: message.alias ?? message.speaker?.alias ?? null,
          authorId: message.author?.id ?? null,
          timestamp: message.timestamp,
        },
      },
    },
  };

  const duration = await getBuffDuration(message, item);
  if (duration) {
    buffData.system.duration = duration;
  }

  const created = [];
  const enabled = [];
  for (const actor of actors) {
    if (!actor.isOwner) {
      ui.notifications.error(format('errorNoPermission', { name: actor.name }));
      continue;
    }

    // Right-clicking a buff in PF1 only disables it, so reuse an existing buff
    // with the same name instead of piling up duplicates. Refresh its duration
    // and source so they reflect this message, then turn it back on.
    const existing = actor.itemTypes.buff.find((b) => b.name === buffData.name);
    if (existing) {
      const updateData = {
        'system.description.value': buffData.system.description.value,
        [`flags.${MODULE_ID}.source`]: buffData.flags[MODULE_ID].source,
      };
      if (buffData.system.duration) {
        updateData['system.duration'] = buffData.system.duration;
      }

      await existing.update(updateData);
      await existing.setActive(true);
      enabled.push(existing);
      continue;
    }

    const [buff] = await actor.createEmbeddedDocuments('Item', [buffData]);
    if (buff) {
      created.push(buff);
    }
  }

  if (created.length) {
    ui.notifications.info(
      format('created', {
        buff: buffData.name,
        actors: created.map((b) => b.actor.name).join(', '),
      }),
    );
  }

  if (enabled.length) {
    ui.notifications.info(
      format('enabled', {
        buff: buffData.name,
        actors: enabled.map((b) => b.actor.name).join(', '),
      }),
    );
  }

  const touched = [...created, ...enabled];
  if (touched.length === 1 && game.settings.get(MODULE_ID, 'openSheet')) {
    touched[0].sheet.render(true);
  }
};

const addContextOption = (_app, options) => {
  options.unshift({
    name: `${MODULE_ID}.contextMenu`,
    icon: '<i class="fa-solid fa-hand-sparkles"></i>',
    condition: (li) => {
      if (game.settings.get(MODULE_ID, 'gmOnly') && !game.user.isGM) {
        return false;
      }

      const message = getMessage(li);
      if (!message) {
        return false;
      }

      return !!(stripHTML(message.content) || stripHTML(message.flavor));
    },
    callback: (li) => {
      const message = getMessage(li);
      if (message) {
        createExtemporeBuff(message);
      }
    },
  });
};

// v13
Hooks.on('getChatMessageContextOptions', addContextOption);

// Expose for macros: game.modules.get('pf1-extempore-effects').api.createExtemporeBuff(message)
Hooks.once('ready', () => {
  game.modules.get(MODULE_ID).api = { createExtemporeBuff };
});
