/** 生产空间视图使用的服务端小班展示类型。 */

export interface TerrainParcel {
  id: number
  /** 小班矢量中的真实业务编号，用于 Three.js 场景标签。 */
  plotId: string
  name: string
  /** [0,1] UV 坐标，u 向右、v 向下对应纹理 */
  polygon: [number, number][]
  area: number
  /** 郁闭度 作业前→作业后 */
  canopy: string
  /** 平均胸径 伐前→伐后 */
  dbh: string
  /** 树种组成 作业前→作业后（部分小班仅作业前） */
  comp: string
  /** 间伐强度描述 */
  intensity: string
  /** 概算（元） */
  budget: number
}

export interface TerrainSurface {
  status: 'READY' | 'PENDING'
  source?: string
  width: number
  height: number
  values: number[]
  min: number
  max: number
  noData?: number
  generatedAt?: string
}
