#!/usr/bin/env node

import os   from 'node:os';

import _    from 'lodash';
import mqtt from 'mqtt';
import ms   from 'ms';
import {
  logger,
  // eslint-disable-next-line no-unused-vars
  sendMail,
} from '@stheine/helpers';

// ###########################################################################
// Config
const notifyTempLimit = 15;
const timeoutToNotify = ms('15m');

// ###########################################################################
// Globals

const friendlyNames   = {};
let   healthInterval;
const hostname        = os.hostname();
const notified        = {};
const timeouts        = {};
let   mqttClient;
let   tempAussen;

// ###########################################################################
// Process handling

const stopProcess = async function() {
  if(healthInterval) {
    clearInterval(healthInterval);
    healthInterval = undefined;
  }

  if(mqttClient) {
    await mqttClient.endAsync();
    mqttClient = undefined;
  }

  logger.info(`Shutdown -------------------------------------------------`);

  // eslint-disable-next-line no-process-exit
  process.exit(0);
};

process.on('SIGTERM', () => stopProcess());

const triggerNotify = async function(raum) {
  logger.debug('notify', {raum});
  await mqttClient.publishAsync(`mqtt-notify/notify`, JSON.stringify({
    message: `${raum} Fenster schliessen`,
    sound:   'none',
    title:   'Fenster',
  }));

//  await sendMail({
//    to:      'technik@heine7.de',
//    subject: `${raum} Fenster schliessen`,
//    html:
//      `<html>${raum} Fenster schliessen</html>`,
//  });
};

// #########################################################################
// Startup
logger.info(`Startup --------------------------------------------------`);

// #########################################################################
// Init MQTT
mqttClient = await mqtt.connectAsync('tcp://192.168.6.5:1883', {clientId: hostname});

// #########################################################################
// Register MQTT events

mqttClient.on('connect',    ()  => logger.info('mqtt.connect'));
mqttClient.on('reconnect',  ()  => logger.info('mqtt.reconnect'));
mqttClient.on('close',      ()  => _.noop() /* logger.info('mqtt.close') */);
mqttClient.on('disconnect', ()  => logger.info('mqtt.disconnect'));
mqttClient.on('offline',    ()  => logger.info('mqtt.offline'));
mqttClient.on('error',      err => logger.info('mqtt.error', err));
mqttClient.on('end',        ()  => _.noop() /* logger.info('mqtt.end') */);

healthInterval = setInterval(async() => {
  await mqttClient.publishAsync(`mqtt-fenster/health/STATE`, 'OK');
}, ms('1min'));

mqttClient.on('message', async(topic, messageBuffer) => {
  const messageRaw = messageBuffer.toString();

  try {
    let message;

    try {
      message = JSON.parse(messageRaw);
    } catch{
      message = messageRaw;
    }

    switch(topic) {
      case 'vito/tele/SENSOR':
        tempAussen = message.tempAussen;
        break;

      case 'homeassistant/binary_sensor/fenstersensor_badezimmer/friendly_name':
      case 'homeassistant/binary_sensor/fenstersensor_kinderbad/friendly_name':
      case 'homeassistant/binary_sensor/fenstersensor_toilette/friendly_name':
      case 'homeassistant/binary_sensor/fenstersensor_test/friendly_name': {
        const name = topic.replace(/^homeassistant\/binary_sensor\/(?<name>.*)\/friendly_name$/, '$<name>');

        friendlyNames[name] = message.replace(/^FensterSensor /, '');
        break;
      }

      case 'homeassistant/binary_sensor/fenstersensor_badezimmer/state':
      case 'homeassistant/binary_sensor/fenstersensor_kinderbad/state':
      case 'homeassistant/binary_sensor/fenstersensor_toilette/state':
      case 'homeassistant/binary_sensor/fenstersensor_test/state': {
        if(tempAussen === undefined) {
          return;
        }

        const contact = message === 'off';
        const name    = topic.replace(/^homeassistant\/binary_sensor\/(?<name>.*)\/state$/, '$<name>');
        const raum    = friendlyNames[name];

        // logger.debug('Fenster', {raum, tempAussen, contact, name, message});

        if(contact) {
          if(notified[raum]) {
            Reflect.deleteProperty(notified, raum);
          }

          if(timeouts[raum]) {
            logger.debug('clearTimeout', {raum});
            clearTimeout(timeouts[raum]);
            Reflect.deleteProperty(timeouts, raum);
          }
        } else if(!notified[raum] && !timeouts[raum] && tempAussen <= notifyTempLimit) {
          logger.debug('setTimeout', {raum});
          timeouts[raum] = setTimeout(async() => {
            Reflect.deleteProperty(timeouts, raum);

            await triggerNotify(raum);

            notified[raum] = true;
          }, timeoutToNotify);
        }
        break;
      }

      default:
        logger.error(`Unhandled topic '${topic}'`, message);
        break;
    }
  } catch(err) {
    logger.error(`Failed mqtt handling for '${topic}': ${messageRaw}`, err);
  }
});

await mqttClient.subscribeAsync('vito/tele/SENSOR');
await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_badezimmer/friendly_name');
await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_badezimmer/state');
await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_kinderbad/friendly_name');
await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_kinderbad/state');
await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_toilette/friendly_name');
await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_toilette/state');
// await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_test/friendly_name');
// await mqttClient.subscribeAsync('homeassistant/binary_sensor/fenstersensor_test/state');

await mqttClient.publishAsync(`mqtt-fenster/health/STATE`, 'OK');
