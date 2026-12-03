import { IconAlertCircle, IconDelete, IconPlus } from '@douyinfe/semi-icons';
import {
  ArrayField,
  Button,
  Dropdown,
  Form,
  Space,
  Tag,
  Tooltip,
} from '@douyinfe/semi-ui';
import type { DropdownProps } from '@douyinfe/semi-ui/lib/es/dropdown';
import { css, cx } from '@emotion/css';
import { useLatest } from 'ahooks';
import { type FC, useMemo } from 'react';
import { t } from '@/share/core/browser';
import type { RULE_TYPE } from '@/share/core/constant';
import type { HeaderItem, Rule } from '@/share/core/types';
import {
  getVirtualKey,
  isModifyHeaderRule,
  isRedirectRule,
  isValidArray,
} from '@/share/core/utils';
import useStorage from '@/share/hooks/use-storage';
import Api from '@/share/pages/api';
import { Toast } from '@/share/pages/toast';
import { tagList } from '../pages/styles';
import { withErrorBoundary } from './error-boundary';
import HeaderField from './header-field';
import Modal from './modal';

interface RuleContentSwitcherEditProps {
  isHeader: boolean;
  ruleType: RULE_TYPE;
  initValue: Array<string | HeaderItem[]>;
  onChange: (v: Array<string | HeaderItem[]>) => void;
}
const RuleContentSwitcherEdit: FC<RuleContentSwitcherEditProps> = props => {
  const { initValue = [''], onChange, isHeader, ruleType } = props;

  const basicStyle = css`
    display: flex;
    flex-direction: column;

    .semi-space > .semi-form-field {
      flex-grow: 1;
      flex-shrink: 1;
    }
  `;

  const headerEditStyle = css`
    gap: 8px;

    > * {
      width: 100%;
    }

    .header-field {
      flex-grow: 1;
      border: 1px solid var(--semi-color-border);
      padding: 8px;
      border-radius: var(--semi-border-radius-medium);
    }
  `;

  return (
    <Form
      initValues={{ value: initValue }}
      onValueChange={v => onChange(v.value)}
    >
      <ArrayField field="value" initValue={initValue}>
        {({ add, arrayFields }) => (
          <div className={cx(basicStyle, { [headerEditStyle]: isHeader })}>
            {arrayFields.map(({ key, field, remove }) => (
              <Space key={key}>
                {isHeader ? (
                  <HeaderField
                    field={field}
                    showOperation
                    ruleType={ruleType}
                  />
                ) : (
                  <Form.Input field={field} noLabel />
                )}
                <Button
                  type="tertiary"
                  icon={<IconDelete />}
                  onClick={remove}
                />
              </Space>
            ))}
            <Button
              icon={<IconPlus />}
              type="primary"
              theme="solid"
              onClick={() => add()}
            >
              {t('add')}
            </Button>
          </div>
        )}
      </ArrayField>
    </Form>
  );
};

interface RuleContentSwitcherProps {
  add?: boolean;
  type: RULE_TYPE;
  children?: any;
  rule: Rule;
  size?: 'small' | 'default';
}

const baseStyle = css`
  .semi-dropdown-menu {
    max-height: 300px;
    max-width: 180px;
    overflow-x: hidden;
    overflow-y: auto;
  }

  .semi-dropdown-item,
  .semi-dropdown-title {
    max-width: 180px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    display: block;
  }
`;

const smallStyle = css`
  .semi-dropdown-item {
    padding: 4px 8px;
    font-size: 13px;
  }
`;

const RuleContentSwitcher: FC<RuleContentSwitcherProps> = props => {
  const { add = false, type, children, rule, size } = props;

  const newestRule = useLatest(rule);
  const key = useMemo(() => getVirtualKey(rule), [rule]);
  const { value, setValue } = useStorage<Array<string | HeaderItem[]>>(
    `rule_switch_${key}`,
    [],
  );

  const isHeader = useMemo(() => isModifyHeaderRule(rule.ruleType), [rule]);

  const menu = useMemo(() => {
    if ((!isHeader && !isRedirectRule(rule.ruleType)) || rule.isFunction) {
      return [];
    }

    const updateRule = async (k: keyof Rule, v: any) => {
      const newRule = { ...newestRule.current };
      newRule[k] = v as never;
      try {
        await Api.saveRule(newRule);
        Toast().success(t('switch_success'));
      } catch (e) {
        Toast().error((e as Error).message);
      }
    };

    /**
     * 所有历史项都只含同一个头（且都是 set）时，把这个头名提成标题，
     * 列表里只显示值，避免每行都重复一遍头名。
     */
    const getCommonHeaderName = () => {
      if (!isValidArray(value)) {
        return;
      }
      let commonName: string | undefined;
      for (const item of value) {
        if (!Array.isArray(item)) {
          return;
        }
        const headers = item.filter((x: HeaderItem) => Boolean(x.name));
        if (headers.length !== 1) {
          return;
        }
        const [header] = headers;
        if (!header) {
          continue;
        }
        if (!commonName) {
          commonName = header.name;
          continue;
        }
        // HTTP 头名不区分大小写
        if (commonName.toLowerCase() !== header.name.toLowerCase()) {
          return;
        }
      }
      return commonName;
    };

    const renderHeaderItems = (items: HeaderItem[]) => (
      <div className={tagList}>
        {items.map((item, index) => {
          const operation = item.operation || 'set';
          const text =
            operation === 'remove'
              ? `${item.name}: ${t('delete')}`
              : `${item.name}: ${item.value}`;
          return (
            <Tag
              color="grey"
              key={`${item.name}-${index}`}
              size="small"
              shape="circle"
            >
              <div className="item-tag" title={text}>
                {text}
              </div>
            </Tag>
          );
        })}
      </div>
    );

    const result: DropdownProps['menu'] = [];

    const commonName = getCommonHeaderName();

    if (commonName) {
      result.push({
        node: 'title',
        name: commonName,
      });
    }

    const renderContent = (x: string | HeaderItem[]) => {
      if (!Array.isArray(x)) {
        return x;
      }
      const headers = x.filter(item => Boolean(item.name));
      const [only] = headers;
      // 公共头的场景下只展示值
      if (
        commonName &&
        headers.length === 1 &&
        only.name.toLowerCase() === commonName.toLowerCase()
      ) {
        return only.value;
      }
      return renderHeaderItems(x);
    };

    if (isValidArray(value)) {
      value.forEach(x => {
        // name 可以是 ReactNode，Semi 的类型未覆盖，这里保持宽松
        const content: any = renderContent(x);

        result.push({
          node: 'item',
          name: content,
          onClick: () => {
            if (isHeader) {
              updateRule('headerItems', x);
            }
            if (isRedirectRule(rule.ruleType)) {
              updateRule('to', x);
            }
          },
        });
      });
    }

    if (add) {
      if (result.length === 0) {
        result.push({
          node: 'item',
          disabled: true,
          name: t('switch_empty'),
        });
      }
      result.push({
        node: 'divider',
      });
      result.push({
        node: 'item',
        name: t('edit'),
        onClick: () => {
          let currentValue: any = [...value];
          if (isHeader) {
            currentValue = currentValue.map((items: any) =>
              Array.isArray(items)
                ? items.map((item: HeaderItem) => ({
                    ...item,
                    operation: item.operation || 'set',
                  }))
                : [],
            );
          }
          Modal.info({
            title: t('switch_title'),
            icon: null,
            content: (
              <RuleContentSwitcherEdit
                isHeader={isHeader}
                ruleType={type}
                initValue={currentValue}
                onChange={v => (currentValue = v)}
              />
            ),
            onOk: () => {
              let finalValue = currentValue.filter((x: any) => Boolean(x));
              if (isHeader) {
                finalValue = (currentValue as HeaderItem[][]).map(items =>
                  (items || [])
                    .filter((x: HeaderItem) => Boolean(x.name))
                    .map((x: HeaderItem) => ({
                      name: x.name,
                      value: x.operation === 'remove' ? '' : x.value,
                      operation: x.operation || 'set',
                    })),
                );
              }
              setValue(finalValue);
            },
          });
        },
      });
    }

    return result;
  }, [add, value, isHeader]);

  if (menu.length === 0) {
    return null;
  }

  if ((!isModifyHeaderRule(type) && !isRedirectRule(type)) || rule.isFunction) {
    return null;
  }

  return (
    <Dropdown
      className={cx(baseStyle, {
        [smallStyle]: size === 'small',
      })}
      style={{ minWidth: '120px' }}
      menu={menu}
      position="bottomRight"
      autoAdjustOverflow
    >
      {children}
    </Dropdown>
  );
};

export default withErrorBoundary(RuleContentSwitcher, ({ error }) => (
  <Tooltip title={(error as Error).message}>
    <IconAlertCircle />
  </Tooltip>
));
