import { type APIResponseTypes, Helpers, Misc, Parser } from 'youtubei.js/react-native'

// YouTube Music can return this badge before the SDK has a corresponding node.
class TextBadge extends Helpers.YTNode {
  static type = 'TextBadge'
  readonly label: Misc.Text
  readonly background_color: number
  readonly text_color: number
  readonly border_color: number

  constructor(data: APIResponseTypes.RawNode) {
    super()
    this.label = new Misc.Text(data.label)
    this.background_color = data.backgroundColor
    this.text_color = data.textColor
    this.border_color = data.borderColor
  }
}

export function registerCatalogParsers() {
  if (!Parser.hasParser(TextBadge.type)) Parser.addRuntimeParser(TextBadge.type, TextBadge)
}
