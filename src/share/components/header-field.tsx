import { IconDelete, IconPlus } from '@douyinfe/semi-icons';
import {
  ArrayField,
  Button,
  Form,
  Space,
  useFormApi,
  useFormState,
} from '@douyinfe/semi-ui';
import type { InputSize } from '@douyinfe/semi-ui/lib/es/input';
import { css, cx } from '@emotion/css';
import { get } from 'lodash-es';
import React from 'react';
import { t } from '@/share/core/browser';
import { RULE_TYPE } from '@/share/core/constant';
import { isAppendHeaderAllowed } from '@/share/core/rule-utils';
import { AutoCompleteField } from './auto-complete';

export const commonHeaders = {
  request: [
    'a-im',
    'accept',
    'accept-charset',
    'accept-datetime',
    'accept-encoding',
    'accept-language',
    'access-control-request-headers',
    'access-control-request-method',
    'authorization',
    'cache-control',
    'connection',
    'content-length',
    'content-md5',
    'content-type',
    'cookie',
    'date',
    'dnt',
    'expect',
    'forwarded',
    'from',
    'front-end-https',
    'host',
    'http2-settings',
    'if-match',
    'if-modified-since',
    'if-none-match',
    'if-range',
    'if-unmodified-since',
    'max-forwards',
    'origin',
    'pragma',
    'proxy-authorization',
    'proxy-connection',
    'range',
    'referer',
    'save-data',
    'te',
    'upgrade',
    'upgrade-insecure-requests',
    'user-agent',
    'via',
    'warning',
    'x-att-deviceid',
    'x-correlation-id',
    'x-csrf-token',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-http-method-override',
    'x-request-id',
    'x-requested-with',
    'x-uidh',
    'x-wap-profile',
  ],
  response: [
    'accept-patch',
    'accept-ranges',
    'access-control-allow-credentials',
    'access-control-allow-headers',
    'access-control-allow-methods',
    'access-control-allow-origin',
    'access-control-expose-headers',
    'access-control-max-age',
    'age',
    'allow',
    'alt-svc',
    'cache-control',
    'connection',
    'content-disposition',
    'content-encoding',
    'content-language',
    'content-length',
    'content-location',
    'content-md5',
    'content-range',
    'content-security-policy',
    'content-type',
    'date',
    'delta-base',
    'etag',
    'expires',
    'im',
    'last-modified',
    'link',
    'location',
    'p3p',
    'pragma',
    'proxy-authenticate',
    'public-key-pins',
    'refresh',
    'retry-after',
    'server',
    'set-cookie',
    'status',
    'strict-transport-security',
    'timing-allow-origin',
    'tk',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'vary',
    'via',
    'warning',
    'www-authenticate',
    'x-content-duration',
    'x-content-security-policy',
    'x-content-type-options',
    'x-correlation-id',
    'x-frame-options',
    'x-powered-by',
    'x-request-id',
    'x-ua-compatible',
    'x-webkit-csp',
    'x-xss-protection',
  ],
};

export interface HeaderFieldProps {
  field: string;
  size?: InputSize;
  className?: string;
  initValue?: any;
  type?: keyof typeof commonHeaders;
  showOperation?: boolean;
  ruleType?: RULE_TYPE;
}

const HeaderField = ({
  field,
  type,
  initValue,
  size,
  className,
  showOperation = false,
  ruleType,
}: HeaderFieldProps) => {
  const formApi = useFormApi();
  const { values } = useFormState();

  const isRequestHeader = ruleType === RULE_TYPE.MODIFY_SEND_HEADER;

  const handleNameChange = (subField: string, name: string) => {
    if (
      showOperation &&
      isRequestHeader &&
      formApi.getValue(`${subField}.operation`) === 'append' &&
      !isAppendHeaderAllowed(RULE_TYPE.MODIFY_SEND_HEADER, name)
    ) {
      formApi.setValue(`${subField}.operation`, 'set');
    }
  };

  return (
    <ArrayField field={field} initValue={initValue}>
      {({ add, addWithInitValue, arrayFields }) => {
        const handleAdd = () => {
          if (showOperation) {
            addWithInitValue({
              name: '',
              value: '',
              operation: 'set',
            });
          } else {
            add();
          }
        };

        return (
          <div
            className={cx(
              'header-field',
              css`
                display: flex;
                flex-direction: column;
                gap: 8px;

                .semi-space > .semi-form-field {
                  padding-top: 0;
                  padding-bottom: 0;
                }

                .name-input {
                  width: 180px;
                  max-width: 40%;
                  flex-shrink: 1;
                  flex-grow: 0;
                }

                .operation-input {
                  width: 96px;
                  flex-shrink: 0;
                }

                .value-input {
                  flex-shrink: 1;
                  flex-grow: 1;
                }
              `,
              className,
            )}
          >
            {arrayFields.map(({ key, field: subField, remove }) => {
              const row = get(values, subField) || {};
              const operation = row.operation || 'set';
              const appendAllowed =
                !showOperation ||
                !isRequestHeader ||
                isAppendHeaderAllowed(
                  RULE_TYPE.MODIFY_SEND_HEADER,
                  String(row.name || ''),
                );

              return (
                <Space key={key}>
                  {type ? (
                    <AutoCompleteField
                      noLabel
                      field={`${subField}.name`}
                      placeholder={t('headerName')}
                      list={commonHeaders[type]}
                      fieldClassName="name-input"
                      size={size}
                      allowEmptyString
                      onChange={name =>
                        handleNameChange(subField, String(name ?? ''))
                      }
                    />
                  ) : (
                    <Form.Input
                      noLabel
                      field={`${subField}.name`}
                      placeholder={t('headerName')}
                      fieldClassName="name-input"
                      size={size}
                      allowEmptyString
                      onChange={name =>
                        handleNameChange(subField, String(name || ''))
                      }
                    />
                  )}
                  {showOperation && (
                    <Form.Select
                      noLabel
                      field={`${subField}.operation`}
                      fieldClassName="operation-input"
                      size={size}
                      optionList={[
                        {
                          label: t('header_operation_set'),
                          value: 'set',
                        },
                        {
                          label: t('header_operation_append'),
                          value: 'append',
                          disabled: !appendAllowed,
                        },
                        {
                          label: t('header_operation_remove'),
                          value: 'remove',
                        },
                      ]}
                    />
                  )}
                  <Form.Input
                    noLabel
                    placeholder={t('headerValue')}
                    field={`${subField}.value`}
                    fieldClassName="value-input"
                    size={size}
                    allowEmptyString
                    disabled={showOperation && operation === 'remove'}
                  />
                  <Button
                    onClick={remove}
                    type="tertiary"
                    icon={<IconDelete />}
                    size={size}
                  />
                </Space>
              );
            })}
            <Button onClick={handleAdd} icon={<IconPlus />}>
              {t('add')}
            </Button>
          </div>
        );
      }}
    </ArrayField>
  );
};

export default HeaderField;
