#!/usr/bin/env node
'use strict';

const { main } = require('../src/index');

const code = main(process.argv.slice(2));
if (typeof code === 'number') process.exitCode = code;
