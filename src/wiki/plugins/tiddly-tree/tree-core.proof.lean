import «tree-core.def»

set_option velvet.semantics.termination "total"

prove_correct columnsByDepth by
  velvet_vcgen [columnsByDepth] with finish
