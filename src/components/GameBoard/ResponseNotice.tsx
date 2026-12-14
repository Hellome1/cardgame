import React from 'react';
import { uiLogger } from '../../utils/UILogger';

interface ResponseNoticeProps {
  title: string;
  hint?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
  onDecline?: () => void;       // 第三个按钮：本轮不打出（放弃本轮响应）
  confirmDisabled?: boolean;
  confirmText?: string;
  cancelText?: string;
  declineText?: string;
  showCancel?: boolean;
  children?: React.ReactNode;
}

/**
 * 响应提示组件 - 可复用的提示面板
 */
export const ResponseNotice: React.FC<ResponseNoticeProps> = ({
  title,
  hint,
  onConfirm,
  onCancel,
  onDecline,
  confirmDisabled = false,
  confirmText = '确定',
  cancelText = '取消',
  declineText = '本轮不打出',
  showCancel = true,
  children,
}) => {
  return (
    <div className="response-notice" data-ui="notice.response">
      <div className="response-notice-text">{title}</div>
      {hint && <div className="response-notice-hint">{hint}</div>}
      {children}
      <div className="response-notice-buttons">
        <button
          className="action-btn btn-confirm"
          data-ui="notice.response-confirm"
          onClick={() => {
            if (confirmDisabled) {
              uiLogger.event('ui.action.rejected', {
                action: 'responseConfirm',
                reason: 'confirm_disabled',
                title,
              }, 'warn', { uiId: 'notice.response-confirm' });
              return;
            }
            uiLogger.withTrace('ui.responseConfirm', { title }, () => {
              onConfirm?.();
              return true;
            });
          }}
          disabled={confirmDisabled}
        >
          {confirmText}
        </button>
        {showCancel && onCancel && (
          <button
            className="action-btn btn-cancel"
            data-ui="notice.response-cancel"
            onClick={() => {
              uiLogger.withTrace('ui.responseCancel', { title }, () => {
                onCancel();
                return true;
              });
            }}
          >
            {cancelText}
          </button>
        )}
        {onDecline && (
          <button
            className="action-btn btn-cancel"
            data-ui="notice.response-decline"
            onClick={() => {
              uiLogger.withTrace('ui.responseDecline', { title }, () => {
                onDecline();
                return true;
              });
            }}
          >
            {declineText}
          </button>
        )}
      </div>
    </div>
  );
};

interface WaitingNoticeProps {
  message: string;
}

/**
 * 等待提示组件
 */
export const WaitingNotice: React.FC<WaitingNoticeProps> = ({ message }) => {
  return (
    <div className="waiting-notice">
      <div className="waiting-notice-text">{message}</div>
    </div>
  );
};

export default ResponseNotice;
