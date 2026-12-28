import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Render visible surfaces into a mask using the same depth test as the model.
// The final pass only colors pixels just outside the selected surface.
export function createOutline(renderer: T.WebGLRenderer) {
  const mask = new T.WebGLRenderTarget(1, 1, { samples: 4 })
  const material = new T.MeshBasicMaterial({ color: 0, side: T.DoubleSide })
  const white = new T.MeshBasicMaterial({ side: T.DoubleSide })
  const pixel = new T.Vector2()
  const edge = new T.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { mask: { value: mask.texture }, pixel: { value: pixel }, tint: { value: new T.Vector3() } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `
      uniform sampler2D mask;
      uniform vec2 pixel;
      uniform vec3 tint;
      varying vec2 vUv;
      void main() {
        float center = texture2D(mask, vUv).r;
        if (center > .99) discard;
        float nearEdge = 0., farEdge = 0.;
        for (int i=0; i<12; i++) {
          float a = float(i) * .52359878;
          vec2 dir = vec2(cos(a), sin(a)) * pixel;
          nearEdge = max(nearEdge, texture2D(mask, vUv + 2.0 * dir).r);
          farEdge = max(farEdge, texture2D(mask, vUv + 3.5 * dir).r);
        }
        gl_FragColor = vec4(mix(vec3(.47,.19,.08),tint,nearEdge),max(farEdge,nearEdge)*(1.-center));
      }
    `
  })
  const quad = new FullScreenQuad(edge)

  return {
    draw(scene: T.Scene, camera: T.Camera, selected: Set<T.Mesh>, color?: string) {
      const tint = edge.uniforms.tint.value
      if (color) tint.fromArray(new T.Color(color).convertLinearToSRGB().toArray())
      else tint.set(0.985, 0.475, 0.302)
      const { width, height } = renderer.domElement
      mask.setSize(width, height)
      pixel.set(renderer.getPixelRatio() / width, renderer.getPixelRatio() / height)
      const originals = new Map<T.Mesh, T.Material | T.Material[]>()
      scene.traverse((mesh) => {
        if (!(mesh instanceof T.Mesh)) return
        originals.set(mesh, mesh.material)
        mesh.material = selected.has(mesh) ? white : material
      })
      renderer.setRenderTarget(mask)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      for (const [mesh, original] of originals) mesh.material = original
      renderer.autoClear = false
      quad.render(renderer)
      renderer.autoClear = true
    },
    dispose() {
      mask.dispose()
      material.dispose()
      white.dispose()
      edge.dispose()
      quad.dispose()
    }
  }
}
