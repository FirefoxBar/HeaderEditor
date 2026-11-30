import { Form, useFormApi, useFormState } from '@douyinfe/semi-ui';
import React, { useEffect } from 'react';
import { BoolRadioGroupField } from '@/pages/options/components/bool-radio';
import { CodeEditorField } from '@/share/components/code-editor';
import HeaderField from '@/share/components/header-field';
import { t } from '@/share/core/browser';
import { RULE_TYPE } from '@/share/core/constant';
import { IS_FIREFOX, isRedirectRule } from '@/share/core/utils';
import usePref from '@/share/hooks/use-pref';
import ENCODING_LIST from '../encoding';
import type { RuleInput } from '../utils';

const Execution = () => {
  const { values } = useFormState();
  const formApi = useFormApi();

  const [showCommonHeader] = usePref('show-common-header');

  const { ruleType, isFunction, condition } = values as RuleInput;
  const isHeaderSend = values.ruleType === 'modifySendHeader';
  const isHeaderReceive = values.ruleType === 'modifyReceiveHeader';
  const isHeader = isHeaderSend || isHeaderReceive;

  const showRunMode =
    ENABLE_DNR && ENABLE_WEB_REQUEST && !isFunction && !condition?.excludeRegex;

  useEffect(() => {
    if (!showRunMode) {
      formApi.setValue('forceRunner', 'auto');
    }
  }, [showRunMode]);

  return (
    <>
      {/* Run mode */}
      <Form.Select
        field="forceRunner"
        label={t('run_mode')}
        optionList={[
          { label: t('run_mode_auto'), value: 'auto' },
          { label: t('run_mode_dnr'), value: 'dnr' },
          { label: t('run_mode_web_request'), value: 'web_request' },
        ]}
        disabled={!showRunMode}
      />
      {/* Response body encoding */}
      {ruleType === RULE_TYPE.MODIFY_RECV_BODY && (
        <Form.Select
          filter
          field="encoding"
          label={t('encoding')}
          helpText={t('encoding_desc')}
          optionList={ENCODING_LIST.map(x => ({ label: x, value: x }))}
        />
      )}
      {/* isFunction or not */}
      <BoolRadioGroupField
        label={t('exec_type')}
        field="isFunction"
        options={[
          { label: t('exec_normal'), value: false },
          { label: t('exec_function'), value: true, disabled: !ENABLE_EVAL },
        ]}
      />
      {/* Redirect */}
      {isRedirectRule(ruleType) && !isFunction && (
        <Form.Input label={t('redirectTo')} field="to" />
      )}
      {/* Header modify */}
      {isHeader && !isFunction && (
        <Form.Slot
          label={t(isHeaderSend ? 'request_headers' : 'response_headers')}
        >
          <HeaderField
            field="editHeader"
            showOperation
            ruleType={ruleType}
            // eslint-disable-next-line no-nested-ternary
            type={
              showCommonHeader
                ? isHeaderSend
                  ? 'request'
                  : 'response'
                : undefined
            }
          />
        </Form.Slot>
      )}
      {ruleType === RULE_TYPE.MODIFY_RECV_BODY && !IS_FIREFOX && (
        <Form.Select
          label={t('request_stage')}
          field="body.stage"
          optionList={[
            { label: t('stage_request'), value: 'Request' },
            { label: t('stage_response'), value: 'Response' },
          ]}
        />
      )}
      {/* Modify body can also modify headers */}
      {ruleType === RULE_TYPE.MODIFY_RECV_BODY && (
        <Form.Slot label={t('response_headers')}>
          <HeaderField
            field="editHeader"
            showOperation
            ruleType={ruleType}
            type={showCommonHeader ? 'response' : undefined}
          />
        </Form.Slot>
      )}
      {/* Custom function */}
      {(isFunction || ruleType === RULE_TYPE.MODIFY_RECV_BODY) && (
        <CodeEditorField
          key={isFunction ? 'code' : 'body.value'}
          field={isFunction ? 'code' : 'body.value'}
          label={t(isFunction ? 'code' : 'response_content')}
          height="200px"
        />
      )}
    </>
  );
};

export default Execution;
