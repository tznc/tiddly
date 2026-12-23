import «bullets-core.def»

set_option velvet.semantics.termination "total"

prove_correct swapAdjacent by
  velvet_vcgen [swapAdjacent] with finish
