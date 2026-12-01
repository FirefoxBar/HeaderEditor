import { IconEdit } from '@douyinfe/semi-icons';
import { Form, Input } from '@douyinfe/semi-ui';
import { css } from '@emotion/css';
import type { ReactNode } from 'react';
import HeaderField from '@/share/components/header-field';
import Modal from '@/share/components/modal';
import { t } from '@/share/core/browser';
import { getInvalidAppendHeaders } from '@/share/core/rule-utils';
import { isModifyHeaderRule, isRedirectRule } from '@/share/core/utils';
import Api from '@/share/pages/api';
import { Toast } from '@/share/pages/toast';
import type { RuleAction } from './types';

const modalCls = css`
  .semi-modal-content > .semi-modal-footer {
    margin-top: 0;
    margin-bottom: 12px;
  }
`;

export const quickEditAction: RuleAction = {
  key: 'edit',
  icon: <IconEdit />,
  title: t('quick_edit'),
  visible: rule =>
    isModifyHeaderRule(rule.ruleType) || isRedirectRule(rule.ruleType),
  onClick: rule => {
    const newRule = { ...rule };

    let content: ReactNode = null;
    if (isRedirectRule(newRule.ruleType)) {
      content = (
        <Form.Slot label={t('redirectTo')}>
          <Input defaultValue={newRule.to} onChange={v => (newRule.to = v)} />
        </Form.Slot>
      );
    }

    if (isModifyHeaderRule(newRule.ruleType)) {
      const defaultValue = (newRule.headerItems || []).map(item => ({
        ...item,
        operation: item.operation || 'set',
      }));
      content = (
        <Form
          initValues={{ header: defaultValue }}
          onValueChange={({ header }) =>
            (newRule.headerItems = (header || [])
              .filter((x: any) => Boolean(x.name))
              .map((x: any) => ({
                name: x.name,
                value: x.operation === 'remove' ? '' : x.value,
                operation: x.operation || 'set',
              })))
          }
        >
          <HeaderField
            field="header"
            type={undefined}
            size="small"
            showOperation
            ruleType={newRule.ruleType}
            className={css`
              .name-input {
                max-width: 28%;
              }
              .operation-input {
                width: 74px;
              }
            `}
          />
        </Form>
      );
    }

    Modal.confirm({
      icon: null,
      closable: false,
      className: modalCls,
      content,

      onOk: async () => {
        if (isRedirectRule(newRule.ruleType) && !newRule.to) {
          Toast().error(t('redirect_empty'));
          return;
        }
        if (isModifyHeaderRule(newRule.ruleType)) {
          const validateValue = (newRule.headerItems || []).filter(item =>
            Boolean(item.name),
          );
          if (validateValue.length === 0) {
            Toast().error(t('header_empty'));
            return;
          }
          const invalidAppendHeaders = getInvalidAppendHeaders(newRule);
          if (invalidAppendHeaders.length > 0) {
            Toast().error(
              t('header_append_not_allowed', invalidAppendHeaders.join(', ')),
            );
            return;
          }
        }
        try {
          await Api.saveRule(newRule);
          Toast().success(t('saved'));
        } catch (e) {
          Toast().error((e as Error).message);
        }
      },
    });
  },
};
