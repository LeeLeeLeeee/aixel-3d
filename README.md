# aixel 3D

**한 줄로 3D 캐릭터를 만들고 움직여, 2D 게임에 쓸 그림으로 뽑는 데스크톱 앱입니다.**

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/preview-still.webp">
  <img src="docs/preview.webp" width="100%" alt="권투 장갑을 낀 보리가 주먹을 뻗는 동작을 시간표와 함께 재생합니다. 아래는 왼쪽부터 새 모델을 부탁하는 화면, 동작을 고르는 화면, 등불의 재질을 고치는 화면입니다.">
</picture>

## 왜 만들었나

2D 캐릭터를 네 방향으로 그리면 방향마다 모습이 조금씩 달라집니다. aixel 3D는 모델 하나를 돌려 찍기 때문에 어느 방향에서도 같은 캐릭터가 나옵니다. 동작을 고치면 모든 방향에 함께 반영됩니다.

## 할 수 있는 일

- **글로 모델 만들기**: 만들 모습을 적으면 AI가 Blender로 부위별 모델을 만듭니다.
- **한 부위만 고치기**: 모델에서 부위를 눌러 색과 재질을 바꾸거나 말로 고칩니다.
- **동작 만들기**: 걷기, 휘두르기, 맞기, 쓰러지기 같은 기본 동작에서 시작해 자세와 박자를 고칩니다.
- **손과 물건 고정**: 움직이는 동안 손이나 든 물건이 미끄러지지 않게 붙잡아 둡니다.
- **세 시점으로 보내기**: 옆뷰, 쿼터뷰, 탑뷰 각도로 찍어 컷 그림으로 보냅니다.

## 함께 쓰는 앱

혼자서도 게임을 끝까지 만들 수 있도록 하는 일마다 앱을 나눴습니다. 앱끼리는 서로의 코드를 불러오지 않고, 정해 둔 형식의 파일로 결과를 주고받습니다.

| 앱 | 하는 일 |
|---|---|
| [game-planner](https://github.com/LeeLeeLeeee/game-planner) | 세계관부터 레벨까지 게임을 기획합니다 |
| [aixel](https://github.com/LeeLeeLeeee/aixel) | 픽셀아트 캐릭터, 타일, 이펙트를 만듭니다 |
| [aixel-paint](https://github.com/LeeLeeLeeee/aixel-paint) | 매끈한 2D 캐릭터, 소품, 배경을 그립니다 |
| **aixel-3d** (이 앱) | 3D 모델을 움직여 2D 게임용 그림으로 뽑습니다 |
| [game-workbench](https://github.com/LeeLeeLeeee/game-workbench) | 그림을 받아 방과 스킬을 만들고 Godot에서 실행합니다 |
| [video-workbench](https://github.com/LeeLeeLeeee/video-workbench) | 게임 그림으로 짧은 영상을 만듭니다 |

## 실행

사용한 기술: Electron, React, TypeScript, three.js, Blender, Codex CLI

```sh
npm ci
npm run dev
```

시험 방법과 저장 형식 같은 자세한 내용은 [개발 문서](docs/development.md)에 있습니다.
