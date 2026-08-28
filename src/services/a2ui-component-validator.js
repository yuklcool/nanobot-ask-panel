import Ajv from 'ajv';
import { ServiceError } from './service-error.js';

const ID_PATTERN = '^[A-Za-z][A-Za-z0-9._:-]{0,127}$';
const componentId = {
  type: 'string',
  minLength: 1,
  maxLength: 128,
  pattern: ID_PATTERN,
};
const dataBinding = {
  type: 'object',
  additionalProperties: false,
  required: ['path'],
  properties: { path: { type: 'string' } },
};
const functionCall = {
  type: 'object',
  additionalProperties: false,
  required: ['call', 'args'],
  properties: {
    call: { type: 'string', minLength: 1, maxLength: 128 },
    args: { type: 'object' },
    returnType: {
      type: 'string',
      enum: ['string', 'number', 'boolean', 'array', 'object', 'any', 'void'],
    },
  },
};
const dynamicString = { oneOf: [{ type: 'string' }, dataBinding, functionCall] };
const dynamicNumber = { oneOf: [{ type: 'number' }, dataBinding, functionCall] };
const dynamicBoolean = { oneOf: [{ type: 'boolean' }, dataBinding, functionCall] };
const dynamicStringList = {
  oneOf: [{ type: 'array', items: { type: 'string' } }, dataBinding, functionCall],
};
const dynamicValue = {
  oneOf: [
    { type: 'string' },
    { type: 'number' },
    { type: 'boolean' },
    { type: 'array' },
    dataBinding,
    functionCall,
  ],
};
const childList = {
  oneOf: [
    { type: 'array', items: componentId },
    {
      type: 'object',
      additionalProperties: false,
      required: ['componentId', 'path'],
      properties: {
        componentId,
        path: { type: 'string' },
      },
    },
  ],
};
const action = {
  type: 'object',
  oneOf: [
    {
      additionalProperties: false,
      required: ['event'],
      properties: {
        event: {
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 128 },
            context: { type: 'object', additionalProperties: dynamicValue },
          },
        },
      },
    },
    {
      additionalProperties: false,
      required: ['functionCall'],
      properties: { functionCall },
    },
  ],
};
const accessibility = {
  type: 'object',
  additionalProperties: false,
  properties: {
    label: dynamicString,
    description: dynamicString,
  },
};
const checkRule = {
  type: 'object',
  additionalProperties: false,
  required: ['condition', 'message'],
  properties: {
    condition: dynamicBoolean,
    message: { type: 'string' },
  },
};
const checkable = {
  checks: { type: 'array', items: checkRule },
  isValid: { type: 'boolean' },
  validationErrors: { type: 'array', items: { type: 'string' } },
};
const common = {
  accessibility,
  weight: { type: 'number' },
};

function componentSchema(name, required = [], properties = {}) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'component', ...required],
    properties: {
      id: componentId,
      component: { const: name },
      ...common,
      ...properties,
    },
  };
}

const layoutProperties = {
  children: childList,
  justify: {
    type: 'string',
    enum: ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch'],
  },
  align: { type: 'string', enum: ['start', 'center', 'end', 'stretch'] },
};
const iconNames = [
  'accountCircle',
  'add',
  'arrowBack',
  'arrowForward',
  'attachFile',
  'calendarToday',
  'call',
  'camera',
  'check',
  'close',
  'delete',
  'download',
  'edit',
  'event',
  'error',
  'fastForward',
  'favorite',
  'favoriteOff',
  'folder',
  'help',
  'home',
  'info',
  'locationOn',
  'lock',
  'lockOpen',
  'mail',
  'menu',
  'moreVert',
  'moreHoriz',
  'notificationsOff',
  'notifications',
  'pause',
  'payment',
  'person',
  'phone',
  'photo',
  'play',
  'print',
  'refresh',
  'rewind',
  'search',
  'send',
  'settings',
  'share',
  'shoppingCart',
  'skipNext',
  'skipPrevious',
  'star',
  'starHalf',
  'starOff',
  'stop',
  'upload',
  'visibility',
  'visibilityOff',
  'volumeDown',
  'volumeMute',
  'volumeOff',
  'volumeUp',
  'warning',
];

const schemas = {
  Text: componentSchema('Text', ['text'], {
    text: dynamicString,
    variant: { type: 'string', enum: ['h1', 'h2', 'h3', 'h4', 'h5', 'caption', 'body'] },
  }),
  Image: componentSchema('Image', ['url'], {
    url: dynamicString,
    description: dynamicString,
    fit: { type: 'string', enum: ['contain', 'cover', 'fill', 'none', 'scaleDown'] },
    variant: {
      type: 'string',
      enum: ['icon', 'avatar', 'smallFeature', 'mediumFeature', 'largeFeature', 'header'],
    },
  }),
  Icon: componentSchema('Icon', ['name'], {
    name: {
      oneOf: [
        { type: 'string', enum: iconNames },
        {
          type: 'object',
          additionalProperties: false,
          required: ['svgPath'],
          properties: { svgPath: { type: 'string' } },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['path'],
          properties: { path: { type: 'string' } },
        },
      ],
    },
  }),
  Video: componentSchema('Video', ['url'], { url: dynamicString }),
  AudioPlayer: componentSchema('AudioPlayer', ['url'], {
    url: dynamicString,
    description: dynamicString,
  }),
  Row: componentSchema('Row', ['children'], layoutProperties),
  Column: componentSchema('Column', ['children'], layoutProperties),
  List: componentSchema('List', ['children'], {
    children: childList,
    direction: { type: 'string', enum: ['vertical', 'horizontal'] },
    align: { type: 'string', enum: ['start', 'center', 'end', 'stretch'] },
    listStyle: { type: 'string', enum: ['ordered', 'unordered', 'none'] },
  }),
  Card: componentSchema('Card', ['child'], { child: componentId }),
  Tabs: componentSchema('Tabs', ['tabs'], {
    tabs: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'child'],
        properties: { title: dynamicString, child: componentId },
      },
    },
  }),
  Modal: componentSchema('Modal', ['trigger', 'content'], {
    trigger: componentId,
    content: componentId,
  }),
  Divider: componentSchema('Divider', [], {
    axis: { type: 'string', enum: ['horizontal', 'vertical'] },
  }),
  Button: componentSchema('Button', ['child', 'action'], {
    child: componentId,
    variant: { type: 'string', enum: ['default', 'primary', 'borderless'] },
    action,
    ...checkable,
  }),
  TextField: componentSchema('TextField', ['label'], {
    label: dynamicString,
    value: dynamicString,
    variant: { type: 'string', enum: ['longText', 'number', 'shortText', 'obscured'] },
    validationRegexp: { type: 'string' },
    ...checkable,
  }),
  CheckBox: componentSchema('CheckBox', ['label', 'value'], {
    label: dynamicString,
    value: dynamicBoolean,
    ...checkable,
  }),
  ChoicePicker: componentSchema('ChoicePicker', ['options', 'value'], {
    label: dynamicString,
    variant: { type: 'string', enum: ['multipleSelection', 'mutuallyExclusive'] },
    options: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'value'],
        properties: { label: dynamicString, value: { type: 'string' } },
      },
    },
    value: dynamicStringList,
    displayStyle: { type: 'string', enum: ['checkbox', 'chips'] },
    filterable: { type: 'boolean' },
    ...checkable,
  }),
  Slider: componentSchema('Slider', ['max', 'value'], {
    label: dynamicString,
    min: { type: 'number' },
    max: { type: 'number' },
    value: dynamicNumber,
    ...checkable,
  }),
  DateTimeInput: componentSchema('DateTimeInput', ['value'], {
    value: dynamicString,
    enableDate: { type: 'boolean' },
    enableTime: { type: 'boolean' },
    min: dynamicString,
    max: dynamicString,
    label: dynamicString,
    ...checkable,
  }),
};

export const BASIC_COMPONENTS = new Set(Object.keys(schemas));

const ajv = new Ajv({ allErrors: true, strict: true });
const validators = new Map(
  Object.entries(schemas).map(([name, schema]) => [name, ajv.compile(schema)]),
);

function errorPath(basePath, instancePath) {
  if (!instancePath) return basePath;
  return instancePath
    .split('/')
    .slice(1)
    .reduce((path, segment) => {
      const decoded = segment.replaceAll('~1', '/').replaceAll('~0', '~');
      return /^\d+$/.test(decoded) ? `${path}[${decoded}]` : `${path}.${decoded}`;
    }, basePath);
}

function formatValidationError(path, error) {
  if (error.keyword === 'required') {
    return `${errorPath(path, error.instancePath)}.${error.params.missingProperty} is required`;
  }
  if (error.keyword === 'additionalProperties') {
    return `${errorPath(path, error.instancePath)} contains unsupported key: `
      + error.params.additionalProperty;
  }
  return `${errorPath(path, error.instancePath)} ${error.message}`;
}

function valueAtInstancePath(value, instancePath) {
  return instancePath
    .split('/')
    .slice(1)
    .reduce((current, segment) => {
      if (current == null) return undefined;
      const decoded = segment.replaceAll('~1', '/').replaceAll('~0', '~');
      return current[decoded];
    }, value);
}

export function validateBasicComponent(component, type, path) {
  const validate = validators.get(type);
  if (!validate) {
    throw new ServiceError(
      400,
      'unsupported_a2ui_component',
      `unsupported basic component: ${type}`,
    );
  }
  if (!validate(component)) {
    const error = validate.errors.find((candidate) => {
      if (candidate.keyword !== 'required') return false;
      const instance = valueAtInstancePath(component, candidate.instancePath);
      if (typeof instance !== 'object' || instance === null) return false;
      if (Object.hasOwn(instance, 'call')) return candidate.params.missingProperty === 'args';
      return true;
    })
      ?? validate.errors.find((candidate) => candidate.keyword === 'additionalProperties')
      ?? validate.errors[0];
    throw new ServiceError(
      400,
      'invalid_a2ui',
      formatValidationError(path, error),
    );
  }
}
