import type { ThemeConfig } from 'antd'

export const commandTheme: ThemeConfig = {
  token: {
    colorPrimary: '#6f8f5f',
    colorInfo: '#5d8fa3',
    colorSuccess: '#6f8f5f',
    colorWarning: '#d99a2b',
    colorError: '#ef4444',
    colorText: '#18181b',
    colorTextSecondary: '#718276',
    colorBgBase: '#ffffff',
    colorBgLayout: '#f2f6f2',
    colorBgContainer: '#ffffff',
    colorBorder: '#d6ddd0',
    borderRadius: 7,
    fontSize: 12.6,
    fontSizeHeading1: 20,
    fontSizeHeading2: 16,
    fontSizeHeading3: 14,
    fontSizeLG: 14,
    fontSizeSM: 12,
    controlHeight: 29,
    controlHeightSM: 22,
    controlHeightLG: 36,
    controlPaddingHorizontal: 11,
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Microsoft YaHei', Arial, sans-serif",
  },
  components: {
    Table: { headerBg: '#f7faf7', headerColor: '#536958', borderColor: '#e8eee8', rowHoverBg: '#f7faf7', cellPaddingBlock: 14, cellPaddingInline: 16, cellPaddingBlockSM: 14, cellPaddingInlineSM: 16 },
    Modal: { borderRadiusLG: 7 },
    Button: {
      primaryShadow: '0 0 0 0 transparent',
      colorPrimaryHover: '#5d7a4f',
      colorPrimaryActive: '#4e6643',
      contentFontSize: 12.6,
      contentFontSizeSM: 12,
      borderRadius: 7,
    },
    Select: {
      colorBgElevated: '#ffffff',
      optionSelectedBg: '#edf5ed',
      optionSelectedColor: '#466b4b',
      fontSize: 12.6,
      borderRadius: 7,
    },
  },
}
