import { z } from 'zod'

export const bodyKind = z.enum(['biped', 'quadruped', 'hop', 'prop'])
export type BodyKind = z.infer<typeof bodyKind>

export const bodyInstruction: Record<BodyKind, string> = {
  biped: '두 발로 걷게 해 줘. 머리, 몸통, 왼팔, 오른팔, 왼손, 오른손, 왼다리, 오른다리, 왼발, 오른발을 이 이름대로 따로 묶어 줘. 신발은 각 발에 붙여 줘. 손에 든 물건은 따로 묶지 말고 쥔 손의 자식 부위로 넣어 줘.',
  quadruped: '네 발로 걷게 해 줘. 머리, 몸통, 왼쪽 앞다리, 오른쪽 앞다리, 왼쪽 뒷다리, 오른쪽 뒷다리를 이 이름대로 따로 묶어 줘. 발은 해당 다리 바로 아래에 속하게 해 줘.',
  hop: '다리 없이 몸통째로 뛸 수 있게 만들어 줘. 얼굴과 몸이 모두 정면을 향하게 해 줘.',
  prop: '게임에 놓을 소품으로 만들어 줘. 나중에 따로 고칠 수 있게 큰 덩어리별로 묶어 줘.'
}
