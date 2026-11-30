import { IconExternalOpen, IconSave } from '@douyinfe/semi-icons';
import {
  Button,
  Form,
  SideSheet,
  Space,
  Toast,
  Typography,
} from '@douyinfe/semi-ui';
import type { FormApi } from '@douyinfe/semi-ui/lib/es/form';
import { css } from '@emotion/css';
import { useRequest } from 'ahooks';
import isEqual from 'fast-deep-equal';
import { RE2JS } from 're2js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { withErrorBoundary } from '@/share/components/error-boundary';
import { t } from '@/share/core/browser';
import { RULE_TYPE } from '@/share/core/constant';
import { prefs } from '@/share/core/prefs';
import { getInvalidAppendHeaders, isIgnoreCase } from '@/share/core/rule-utils';
import type { Rule } from '@/share/core/types';
import { isModifyHeaderRule, isRedirectRule } from '@/share/core/utils';
import Api from '@/share/pages/api';
import { getHelpUrl } from '@/share/pages/get-help-url';
import FormContent from './form-content';
import { EMPTY_RULE, getInput, getRuleFromInput } from './utils';

const { Text } = Typography;

interface EditProps {
  visible: boolean;
  rule?: Rule;
  onClose: () => void;
}

const Edit = ({ visible, rule: ruleProp, onClose }: EditProps) => {
  const formApi = useRef<FormApi>();
  // 最近一次成功保存的表单值
  const initialValuesRef = useRef<ReturnType<typeof getInput>>();
  const [isDirty, setIsDirty] = useState(false);
  // 标识当前编辑器会话，防止旧请求影响新打开的编辑器
  const editorSessionRef = useRef(0);
  // 防止同一时间重复提交
  const isSubmittingRef = useRef(false);

  const handleClose = () => {
    editorSessionRef.current += 1;
    onClose();
  };

  const [isEdit, setIsEdit] = useState(Boolean(ruleProp));

  const initInput = useMemo(() => {
    const rule = ruleProp || EMPTY_RULE;
    return getInput(rule);
  }, [ruleProp]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const sessionId = ++editorSessionRef.current;

    initialValuesRef.current = initInput;
    setIsDirty(false);
    formApi.current?.reset();
    formApi.current?.setValues(initInput);
    setIsEdit(Boolean(ruleProp));
    return () => {
      // 关闭或切换编辑器时，使当前会话失效
      if (editorSessionRef.current === sessionId) {
        editorSessionRef.current += 1;
      }
    };
  }, [visible, initInput, ruleProp]);

  const { runAsync: submitAsync, loading } = useRequest(
    async (closeAfterSave: boolean, sessionId: number) => {
      if (!formApi.current) {
        throw new Error('No form api');
      }
      const rule = getRuleFromInput(formApi.current.getValues());
      // 常规检查
      if (!rule.name) {
        throw new Error(t('name_empty'));
      }
      if (!rule.condition) {
        throw new Error(t('match_rule_empty'));
      }
      if (rule.condition.regex) {
        let err: Error | undefined;
        try {
          RE2JS.compile(
            rule.condition.regex,
            isIgnoreCase(rule) ? RE2JS.CASE_INSENSITIVE : 0,
          );
        } catch (e) {
          err = e as Error;
        }
        if (err && ENABLE_WEB_REQUEST) {
          try {
            new RegExp(rule.condition.regex);
            rule.forceRunner = 'web_request';
            err = undefined;
          } catch (e) {
            err = e as Error;
          }
        }
        if (err) {
          throw err;
        }
      }
      if (
        [
          'all',
          'url',
          'urlPrefix',
          'method',
          'domain',
          'regex',
          'urlFilter',
          'resourceTypes',
        ].every(
          x =>
            typeof rule.condition![x as keyof Rule['condition']] ===
            'undefined',
        )
      ) {
        throw new Error(t('match_rule_empty'));
      }
      if (rule.ruleType !== RULE_TYPE.MODIFY_RECV_BODY && !rule.encoding) {
        rule.encoding = 'UTF-8';
      }

      if (rule.isFunction) {
        if (rule.code === '') {
          throw new Error(t('code_empty'));
        }
      } else {
        if (isRedirectRule(rule.ruleType) && !rule.to) {
          throw new Error(t('redirect_empty'));
        }
        if (isModifyHeaderRule(rule.ruleType)) {
          const validateValue = (rule.headerItems || []).filter(item =>
            Boolean(item.name),
          );
          if (validateValue.length === 0) {
            throw new Error(t('header_empty'));
          }
          const invalidAppendHeaders = getInvalidAppendHeaders(rule);
          if (invalidAppendHeaders.length > 0) {
            throw new Error(
              t('header_append_not_allowed', invalidAppendHeaders.join(', ')),
            );
          }
        }
      }

      // 检查是否有开启
      if (rule.ruleType === RULE_TYPE.MODIFY_RECV_BODY) {
        if (!prefs.get('modify-body')) {
          prefs.set('modify-body', true);
          Toast.info(t('auto_enable_modify_body'));
        }
      }

      const savedRule = await Api.saveRule(rule);
      return { savedRule, sessionId };
    },
    {
      manual: true,
      onSuccess: ({ savedRule, sessionId }, [closeAfterSave]) => {
        // 忽略已经关闭或切换编辑器会话的旧请求
        if (sessionId !== editorSessionRef.current) {
          return;
        }

        if (closeAfterSave) {
          handleClose();
          return;
        }
        // 保留新建规则时生成的 ID，避免再次 Apply 时重复创建
        formApi.current?.setValue('id', savedRule.id);
        initialValuesRef.current = formApi.current?.getValues();
        setIsDirty(false);

        // 保存成功后切换为编辑模式
        setIsEdit(true);
      },
      onError: (e, params) => {
        if (params[1] !== editorSessionRef.current) {
          return;
        }

        Toast.error(e.message);
      },
    },
  );

  // 同步拦截重复提交，成功或失败后释放锁
  const doSubmit = (closeAfterSave: boolean, sessionId: number) => {
    if (isSubmittingRef.current) {
      return;
    }

    isSubmittingRef.current = true;
    void submitAsync(closeAfterSave, sessionId).finally(() => {
      isSubmittingRef.current = false;
    });
  };

  return (
    <SideSheet
      placement="right"
      visible={visible}
      onCancel={handleClose}
      title={isEdit ? t('edit') : t('add')}
      keepDOM={false}
      width="100vw"
      className={css`
        .semi-sidesheet-inner {
          width: 100vw;
          max-width: 800px;

          .semi-collapse {
            .semi-collapse-header {
              margin-left: 0;
              margin-right: 0;
            }
            .semi-collapse-content {
              padding-left: 0;
              padding-right: 0;
            }
          }

          .semi-form {
            .semi-form-field-main {
              > .semi-autocomplete,
              > .semi-select {
                width: 100%;
              }
            }
            .semi-form-field-label {
              width: 140px;

              @media screen and (max-width: 600px) {
                width: 100px;
              }
            }
          }
        }
      `}
      footer={
        <div
          className={css`
            gap: 8px;
            display: flex;
            flex-direction: row;
            justify-content: space-between;
            align-items: center;

            @media screen and (max-width: 600px) {
              flex-direction: column;
              align-items: flex-end;
            }
          `}
        >
          <span>
            {MANIFEST_VER === 'v3' && (
              <Text
                type="tertiary"
                link={{ href: getHelpUrl('guide/index'), target: '_blank' }}
              >
                {t('lite_edit_tip')}
              </Text>
            )}
          </span>
          <Space>
            <Button
              type="tertiary"
              icon={<IconExternalOpen />}
              onClick={() => Api.openURL(getHelpUrl('guide/rule'))}
            >
              {t('help')}
            </Button>
            <Button
              type="tertiary"
              onClick={() => doSubmit(false, editorSessionRef.current)}
              icon={<IconSave />}
              loading={loading}
              disabled={!isDirty || loading}
            >
              {t('apply')}
            </Button>
            <Button
              theme="solid"
              onClick={() => doSubmit(true, editorSessionRef.current)}
              icon={<IconSave />}
              loading={loading}
              disabled={loading}
            >
              {t('save_and_close')}
            </Button>
          </Space>
        </div>
      }
    >
      <Form
        labelCol={{ fixedSpan: 4 }}
        getFormApi={api => (formApi.current = api)}
        onValueChange={values => {
          setIsDirty(!isEqual(values, initialValuesRef.current));
        }}
        labelPosition="left"
        labelAlign="right"
        initValues={initInput}
      >
        <FormContent isEdit={isEdit} />
      </Form>
    </SideSheet>
  );
};

export default withErrorBoundary(Edit);
